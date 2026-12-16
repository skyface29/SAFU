pluginManagement {
    repositories {
        google()
        if (System.getenv("ARKTIKA_CI_MAVEN_MIRROR") == "1") {
            maven("https://maven-central.storage-download.googleapis.com/maven2")
        } else mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        if (System.getenv("ARKTIKA_CI_MAVEN_MIRROR") == "1") {
            maven("https://maven-central.storage-download.googleapis.com/maven2")
        } else mavenCentral()
        // tess-two (распознавание текста) — с зеркала Maven Central
        exclusiveContent {
            forRepository { maven("https://maven-central.storage-download.googleapis.com/maven2") }
            filter { includeGroup("com.rmtheis") }
        }
    }
}
rootProject.name = "SAFU"
include(":app")
