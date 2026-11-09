import com.android.build.api.artifact.ScopedArtifact
import com.android.build.api.artifact.SingleArtifact
import com.android.build.api.variant.ScopedArtifacts
import org.gradle.api.DefaultTask
import org.gradle.api.GradleException
import org.gradle.api.Project
import org.gradle.api.artifacts.Configuration
import org.gradle.api.artifacts.component.ComponentIdentifier
import org.gradle.api.artifacts.component.ModuleComponentIdentifier
import org.gradle.api.artifacts.component.ProjectComponentIdentifier
import org.gradle.api.attributes.Category
import org.gradle.api.attributes.LibraryElements
import org.gradle.api.attributes.Usage
import org.gradle.api.file.ConfigurableFileCollection
import org.gradle.api.file.Directory
import org.gradle.api.file.DirectoryProperty
import org.gradle.api.file.RegularFile
import org.gradle.api.file.RegularFileProperty
import org.gradle.api.provider.ListProperty
import org.gradle.api.provider.Provider
import org.gradle.api.tasks.CacheableTask
import org.gradle.api.tasks.Classpath
import org.gradle.api.tasks.Input
import org.gradle.api.tasks.InputFile
import org.gradle.api.tasks.OutputDirectory
import org.gradle.api.tasks.OutputFile
import org.gradle.api.tasks.PathSensitive
import org.gradle.api.tasks.PathSensitivity
import org.gradle.api.tasks.TaskAction
import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import java.io.File
import java.nio.file.Files
import java.security.MessageDigest
import java.util.jar.JarEntry
import java.util.jar.JarFile
import java.util.jar.JarInputStream
import java.util.jar.JarOutputStream
import java.util.zip.ZipFile

abstract class EmbeddedRuntimeArtifactTask : DefaultTask() {
    protected fun ByteArray.sha256(): String =
        MessageDigest
            .getInstance("SHA-256")
            .digest(this)
            .joinToString("") { "%02x".format(it) }

    protected enum class EntryDisposition {
        INCLUDE,
        IGNORE,
        REJECT,
    }

    protected fun classifyEntry(name: String): EntryDisposition {
        if (!name.isCanonicalArchiveEntryName()) return EntryDisposition.REJECT
        return when {
            name.endsWith(".class") -> EntryDisposition.INCLUDE
            isDirectKotlinModuleMetadata(name) -> EntryDisposition.INCLUDE
            name.isStandardPackagingMetadata() -> EntryDisposition.IGNORE
            else -> EntryDisposition.REJECT
        }
    }

    protected fun isDirectKotlinModuleMetadata(name: String): Boolean {
        if (!name.startsWith("META-INF/") || !name.endsWith(".kotlin_module")) return false
        return name.removePrefix("META-INF/").let { relativeName ->
            '/' !in relativeName && relativeName.removeSuffix(".kotlin_module").isNotEmpty()
        }
    }

    private fun String.isCanonicalArchiveEntryName(): Boolean {
        if (isBlank() || startsWith('/') || '\\' in this || any(Char::isISOControl)) return false
        if (length >= WINDOWS_DRIVE_PREFIX_LENGTH && this[0].isLetter() && this[1] == ':' && this[2] == '/') {
            return false
        }
        return split('/').all { segment ->
            segment.isNotEmpty() && segment != "." && segment != ".."
        }
    }

    private fun String.isStandardPackagingMetadata(): Boolean {
        if (this == "META-INF/MANIFEST.MF") return true
        if (!startsWith("META-INF/")) return false
        val relativeName = removePrefix("META-INF/")
        return '/' !in relativeName &&
            (relativeName.endsWith(".SF") || relativeName.endsWith(".DSA") || relativeName.endsWith(".RSA"))
    }

    private companion object {
        const val WINDOWS_DRIVE_PREFIX_LENGTH = 3
    }
}

private fun ComponentIdentifier.isProvidedEmbeddedRuntimeComponent(): Boolean =
    when (this) {
        is ModuleComponentIdentifier -> {
            when ("$group:$module") {
                "org.jetbrains.kotlin:kotlin-stdlib" -> version.startsWith("2.")
                "org.jetbrains:annotations" -> version == "13.0"
                else -> false
            }
        }

        else -> {
            false
        }
    }

private fun Project.componentIds(
    configuration: Configuration,
    predicate: (ComponentIdentifier) -> Boolean,
): Provider<List<String>> =
    providers.provider {
        configuration.incoming.resolutionResult.allComponents
            .map { it.id }
            .filter(predicate)
            .map(ComponentIdentifier::getDisplayName)
            .distinct()
            .sorted()
    }

@CacheableTask
abstract class ValidateEmbeddedRuntimeClosure : DefaultTask() {
    @get:Input
    abstract val actualRuntimeProjectComponents: ListProperty<String>

    @get:Input
    abstract val embeddedRuntimeProjectComponents: ListProperty<String>

    @get:Input
    abstract val unprovidedEmbeddedRuntimeComponents: ListProperty<String>

    @TaskAction
    fun validate() {
        val unprovided = unprovidedEmbeddedRuntimeComponents.get()
        check(unprovided.isEmpty()) {
            "embedded.runtime.unprovided-dependency: ${unprovided.joinToString()}. " +
                "Embedded runtime closure may use only internal project modules, Kotlin stdlib 2.x and JetBrains annotations 13.0."
        }
        val missingRoots = actualRuntimeProjectComponents.get() - embeddedRuntimeProjectComponents.get().toSet()
        check(missingRoots.isEmpty()) {
            "embedded.runtime.undeclared-project-dependency: ${missingRoots.joinToString()}. " +
                "Declare every internal runtime project dependency in embeddedRuntime or the variant embedded runtime configuration."
        }
    }
}

abstract class ValidateEmbeddedRuntimeEntryPolicy : EmbeddedRuntimeArtifactTask() {
    @TaskAction
    fun validate() {
        mapOf(
            "dev/appobserve/Runtime.class" to EntryDisposition.INCLUDE,
            "META-INF/semantic-traversal.kotlin_module" to EntryDisposition.INCLUDE,
            "META-INF/MANIFEST.MF" to EntryDisposition.IGNORE,
            "META-INF/SIGNATURE.SF" to EntryDisposition.IGNORE,
            "../Runtime.class" to EntryDisposition.REJECT,
            "/Runtime.class" to EntryDisposition.REJECT,
            "C:/Runtime.class" to EntryDisposition.REJECT,
            "app\\tich\\Runtime.class" to EntryDisposition.REJECT,
            "dev//Runtime.class" to EntryDisposition.REJECT,
            "dev/./Runtime.class" to EntryDisposition.REJECT,
            "dev/../Runtime.class" to EntryDisposition.REJECT,
            "dev/appobserve/Runtime\u0000.class" to EntryDisposition.REJECT,
            "META-INF/.kotlin_module" to EntryDisposition.REJECT,
        ).forEach { (entryName, expected) ->
            check(classifyEntry(entryName) == expected) {
                "embedded.runtime.entry-policy-contract-failed: $entryName expected $expected."
            }
        }
    }
}

@CacheableTask
abstract class ExtractEmbeddedRuntimeKotlinMetadata : EmbeddedRuntimeArtifactTask() {
    @get:Classpath
    abstract val embeddedRuntimeJars: ConfigurableFileCollection

    @get:OutputDirectory
    abstract val outputDirectory: DirectoryProperty

    @TaskAction
    fun extract() {
        val metadata = linkedMapOf<String, ByteArray>()
        embeddedRuntimeJars.files.sortedBy { it.absolutePath }.forEach { jar ->
            require(jar.extension == "jar") {
                "embedded.runtime.unsupported-artifact: expected a JVM JAR, got $jar."
            }
            JarFile(jar).use { archive ->
                archive.entries().asSequence().filterNot { it.isDirectory }.forEach { entry ->
                    when (classifyEntry(entry.name)) {
                        EntryDisposition.IGNORE -> {
                            Unit
                        }

                        EntryDisposition.REJECT -> {
                            throw GradleException(
                                "embedded.runtime.unsupported-entry: ${entry.name} from embedded runtime $jar.",
                            )
                        }

                        EntryDisposition.INCLUDE -> {
                            if (isDirectKotlinModuleMetadata(entry.name)) {
                                check(
                                    metadata.putIfAbsent(entry.name, archive.getInputStream(entry).readBytes()) == null,
                                ) {
                                    "embedded.runtime.duplicate-metadata: ${entry.name} from embedded runtime $jar."
                                }
                            }
                        }
                    }
                }
            }
        }

        val orderedMetadata = metadata.toSortedMap()
        val destination = outputDirectory.get().asFile
        check(destination.deleteRecursively()) {
            "embedded.runtime.generated-metadata-cleanup-failed: $destination."
        }
        destination.mkdirs()
        orderedMetadata.forEach { (name, bytes) ->
            destination.resolve(name).apply {
                parentFile.mkdirs()
                writeBytes(bytes)
            }
        }
    }
}

@CacheableTask
abstract class EmbedProjectRuntimeClasses : EmbeddedRuntimeArtifactTask() {
    @get:Classpath
    abstract val bridgeJars: ListProperty<RegularFile>

    @get:Classpath
    abstract val bridgeDirectories: ListProperty<Directory>

    @get:Classpath
    abstract val embeddedRuntimeJars: ConfigurableFileCollection

    @get:OutputFile
    abstract val outputJar: RegularFileProperty

    @get:OutputFile
    abstract val inventoryFile: RegularFileProperty

    @TaskAction
    fun embed() {
        val entries = linkedMapOf<String, ByteArray>()
        bridgeDirectories.get().sortedBy { it.asFile.absolutePath }.forEach { directory ->
            readDirectory(directory.asFile, entries)
        }
        bridgeJars.get().sortedBy { it.asFile.absolutePath }.forEach { jar ->
            readJar(jar.asFile, entries, origin = "bridge")
        }
        embeddedRuntimeJars.files.sortedBy { it.absolutePath }.forEach { jar ->
            require(jar.extension == "jar") {
                "embedded.runtime.unsupported-artifact: expected a JVM JAR, got $jar. " +
                    "Android AAR, native libraries and resources require an explicit packaging contract."
            }
            readJar(jar, entries, origin = "embedded runtime")
        }

        val orderedEntries = entries.toSortedMap()
        val destination = outputJar.get().asFile
        destination.parentFile.mkdirs()
        JarOutputStream(destination.outputStream().buffered()).use { output ->
            orderedEntries.forEach { (name, bytes) ->
                output.putNextEntry(JarEntry(name).apply { time = 0L })
                output.write(bytes)
                output.closeEntry()
            }
        }
        inventoryFile.get().asFile.apply {
            parentFile.mkdirs()
            writeText(orderedEntries.entries.joinToString(separator = "\n") { (name, bytes) -> "$name\t${bytes.sha256()}" } + "\n")
        }
    }

    private fun readDirectory(
        directory: File,
        entries: MutableMap<String, ByteArray>,
    ) {
        Files.walk(directory.toPath()).use { paths ->
            paths.filter(Files::isRegularFile).forEach { path ->
                val name =
                    directory
                        .toPath()
                        .relativize(path)
                        .toString()
                        .replace(File.separatorChar, '/')
                collectEntry(name, Files.readAllBytes(path), entries, origin = "bridge")
            }
        }
    }

    private fun readJar(
        jar: File,
        entries: MutableMap<String, ByteArray>,
        origin: String,
    ) {
        JarFile(jar).use { archive ->
            archive.entries().asSequence().filterNot { it.isDirectory }.forEach { entry ->
                collectEntry(entry.name, archive.getInputStream(entry).readBytes(), entries, origin)
            }
        }
    }

    private fun collectEntry(
        name: String,
        bytes: ByteArray,
        entries: MutableMap<String, ByteArray>,
        origin: String,
    ) {
        when (classifyEntry(name)) {
            EntryDisposition.IGNORE -> return

            EntryDisposition.REJECT -> throw GradleException(
                "embedded.runtime.unsupported-entry: $name from $origin. " +
                    "Embedded modules may supply classes and direct, unique Kotlin module metadata only.",
            )

            EntryDisposition.INCLUDE -> Unit
        }
        check(entries.putIfAbsent(name, bytes) == null) {
            "embedded.runtime.duplicate-entry: $name from $origin. " +
                "Runtime classes and Kotlin module metadata must have one owner."
        }
    }
}

abstract class VerifyEmbeddedRuntimeClosure : EmbeddedRuntimeArtifactTask() {
    @get:InputFile
    @get:PathSensitive(PathSensitivity.NONE)
    abstract val aar: RegularFileProperty

    @get:InputFile
    @get:PathSensitive(PathSensitivity.NONE)
    abstract val expectedInventory: RegularFileProperty

    @get:Input
    abstract val requiredKotlinModuleMetadata: ListProperty<String>

    @get:Input
    abstract val requiredBridgeClasses: ListProperty<String>

    @TaskAction
    fun verify() {
        val actualEntries =
            ZipFile(aar.get().asFile).use { archive ->
                val classes =
                    archive.getEntry("classes.jar")
                        ?: throw GradleException("embedded.runtime.invalid-aar: classes.jar is missing from ${aar.get().asFile}")
                JarInputStream(archive.getInputStream(classes).buffered()).use { input ->
                    linkedMapOf<String, String>().apply {
                        while (true) {
                            val entry = input.nextJarEntry ?: break
                            if (entry.isDirectory) continue
                            when (classifyEntry(entry.name)) {
                                EntryDisposition.IGNORE -> {
                                    Unit
                                }

                                EntryDisposition.REJECT -> {
                                    throw GradleException(
                                        "embedded.runtime.unsupported-final-entry: ${entry.name} in ${aar.get().asFile}.",
                                    )
                                }

                                EntryDisposition.INCLUDE -> {
                                    check(
                                        putIfAbsent(entry.name, input.readBytes().sha256()) == null,
                                    ) {
                                        "embedded.runtime.duplicate-final-entry: ${entry.name} in ${aar.get().asFile}."
                                    }
                                }
                            }
                        }
                    }
                }
            }
        val actualInventory =
            actualEntries
                .toSortedMap()
                .entries
                .joinToString(separator = "\n") { (name, digest) -> "$name\t$digest" } + "\n"
        val expected = expectedInventory.get().asFile.readText()
        val expectedNames =
            expected
                .lineSequence()
                .filter(String::isNotBlank)
                .map { line -> line.substringBefore('\t') }
                .toSet()
        requiredKotlinModuleMetadata.get().forEach { requiredEntry ->
            check(requiredEntry in expectedNames) {
                "embedded.runtime.required-metadata-missing-from-inputs: $requiredEntry."
            }
            check(requiredEntry in actualEntries) {
                "embedded.runtime.required-metadata-missing-from-aar: $requiredEntry in ${aar.get().asFile}."
            }
        }
        requiredBridgeClasses.get().forEach { requiredEntry ->
            check(requiredEntry in actualEntries) {
                "embedded.runtime.required-bridge-class-missing-from-aar: $requiredEntry in ${aar.get().asFile}."
            }
        }
        check(actualInventory == expected) {
            "embedded.runtime.inventory-mismatch: ${aar.get().asFile}. " +
                "Final classes.jar differs from the verified embedded runtime inventory."
        }
    }
}

plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
    `maven-publish`
}

android {
    namespace = "dev.appobserve.bridge.android"
    compileSdk = 35

    defaultConfig {
        minSdk = 28
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildTypes {
        debug { isMinifyEnabled = false }
        release { isMinifyEnabled = false }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    publishing {
        singleVariant("release") {
            withSourcesJar()
        }
    }
}

kotlin {
    compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }
}

val embeddedRuntime =
    configurations.create("embeddedRuntime") {
        isCanBeConsumed = false
        isCanBeResolved = false
    }

val semanticTraversalProjectPath =
    if (rootProject.findProject(":semantic-traversal") != null) {
        ":semantic-traversal"
    } else {
        ":helper:semantic-traversal"
    }

dependencies {
    add(embeddedRuntime.name, project(semanticTraversalProjectPath))
    compileOnly(project(semanticTraversalProjectPath))
    testImplementation(project(semanticTraversalProjectPath))
    implementation(platform("androidx.compose:compose-bom:2024.10.01"))
    implementation("androidx.compose.ui:ui")
    implementation("org.json:json:20240303")

    testImplementation(kotlin("test"))
    testImplementation("org.json:json:20240303")
}

val validateEmbeddedRuntimeEntryPolicy =
    tasks.register<ValidateEmbeddedRuntimeEntryPolicy>(
        "validateEmbeddedRuntimeEntryPolicy",
    )

androidComponents {
    onVariants(selector().all()) { variant ->
        val variantCapitalized = variant.name.replaceFirstChar(Char::uppercase)
        val variantEmbeddedRuntime =
            configurations.maybeCreate("${variant.name}EmbeddedRuntime").apply {
                isCanBeConsumed = false
                isCanBeResolved = false
                extendsFrom(embeddedRuntime)
            }
        val embeddedRuntimeClasspath =
            configurations.maybeCreate("${variant.name}EmbeddedRuntimeClasspath").apply {
                isCanBeConsumed = false
                isCanBeResolved = true
                extendsFrom(variantEmbeddedRuntime)
                attributes {
                    attribute(Usage.USAGE_ATTRIBUTE, objects.named(Usage.JAVA_RUNTIME))
                    attribute(Category.CATEGORY_ATTRIBUTE, objects.named(Category.LIBRARY))
                    attribute(LibraryElements.LIBRARY_ELEMENTS_ATTRIBUTE, objects.named(LibraryElements.JAR))
                }
            }
        val actualRuntimeClasspath = configurations.getByName("${variant.name}RuntimeClasspath")
        val embeddedProjectRuntimeArtifacts =
            embeddedRuntimeClasspath.incoming
                .artifactView {
                    componentFilter { it is ProjectComponentIdentifier }
                }.files
        val validateRuntime =
            tasks.register<ValidateEmbeddedRuntimeClosure>(
                "validate${variantCapitalized}EmbeddedRuntime",
            ) {
                dependsOn(validateEmbeddedRuntimeEntryPolicy)
                actualRuntimeProjectComponents.set(componentIds(actualRuntimeClasspath) { it is ProjectComponentIdentifier })
                embeddedRuntimeProjectComponents.set(componentIds(embeddedRuntimeClasspath) { it is ProjectComponentIdentifier })
                unprovidedEmbeddedRuntimeComponents.set(
                    componentIds(embeddedRuntimeClasspath) {
                        it !is ProjectComponentIdentifier && !it.isProvidedEmbeddedRuntimeComponent()
                    },
                )
            }
        val embedRuntime =
            tasks.register<EmbedProjectRuntimeClasses>(
                "embed${variantCapitalized}ProjectRuntimeClasses",
            ) {
                dependsOn(validateRuntime)
                embeddedRuntimeJars.from(embeddedProjectRuntimeArtifacts)
                inventoryFile.set(layout.buildDirectory.file("intermediates/embedded-runtime-inventory/${variant.name}.txt"))
            }
        val extractKotlinMetadata =
            tasks.register<ExtractEmbeddedRuntimeKotlinMetadata>(
                "extract${variantCapitalized}EmbeddedRuntimeKotlinMetadata",
            ) {
                dependsOn(validateRuntime)
                embeddedRuntimeJars.from(embeddedProjectRuntimeArtifacts)
                outputDirectory.set(
                    layout.buildDirectory.dir("generated/embedded-runtime-kotlin-metadata/${variant.name}"),
                )
            }
        requireNotNull(variant.sources.resources) {
            "embedded.runtime.java-resources-source-api-unavailable: ${variant.name}."
        }.addGeneratedSourceDirectory(
            extractKotlinMetadata,
            ExtractEmbeddedRuntimeKotlinMetadata::outputDirectory,
        )
        variant.artifacts
            .forScope(ScopedArtifacts.Scope.PROJECT)
            .use(embedRuntime)
            .toTransform(
                ScopedArtifact.CLASSES,
                EmbedProjectRuntimeClasses::bridgeJars,
                EmbedProjectRuntimeClasses::bridgeDirectories,
                EmbedProjectRuntimeClasses::outputJar,
            )

        val verifyRuntimeClosure =
            tasks.register<VerifyEmbeddedRuntimeClosure>(
                "verify${variantCapitalized}EmbeddedRuntimeClosure",
            ) {
                aar.set(variant.artifacts.get(SingleArtifact.AAR))
                expectedInventory.set(embedRuntime.flatMap { it.inventoryFile })
                requiredKotlinModuleMetadata.set(
                    listOf(
                        "META-INF/android-bridge_${variant.name}.kotlin_module",
                        "META-INF/semantic-traversal.kotlin_module",
                    ),
                )
                requiredBridgeClasses.set(
                    listOf(
                        "dev/appobserve/bridge/android/AppObserveBridgeContract.class",
                        "dev/appobserve/bridge/android/BridgePayloadShapePolicy.class",
                    ),
                )
            }
        tasks
            .matching {
                it.name == "compile${variantCapitalized}Kotlin" ||
                    it.name == "compile${variantCapitalized}JavaWithJavac"
            }.configureEach {
                dependsOn(validateRuntime)
            }
        tasks.matching { it.name == "bundle${variantCapitalized}Aar" }.configureEach {
            finalizedBy(verifyRuntimeClosure)
        }
        tasks.register("prepare${variantCapitalized}EmbeddedBridgeAar") {
            group = "build"
            description = "Builds and verifies the standalone ${variant.name} embedded bridge AAR."
            dependsOn(verifyRuntimeClosure)
        }
    }
}

publishing {
    publications {
        register<MavenPublication>("release") {
            artifactId = "app-observe-android-bridge"
            afterEvaluate {
                from(components["release"])
            }
            pom {
                name.set("App Observe Android Bridge")
                description.set("A self-contained Android AAR exposing Compose semantics over a loopback HTTP contract.")
            }
        }
    }
}
