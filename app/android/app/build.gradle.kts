import java.io.File
import java.net.URI
import java.util.Properties

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// The release key, from android/key.properties (never in Git: CI writes it
// from the repository's secrets). storeFile, storePassword, keyAlias,
// keyPassword.
val releaseKey = Properties().apply {
    val file = rootProject.file("key.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}

android {
    namespace = "com.ralysnd.ember"
    // Build 2104: compileSdk 37 — the WG Tunnel backend
    // AARs (backend-android, backend-android-jni, and the
    // androidx.core 1.19.1 they pull) declare
    // minCompileSdk 37, and checkReleaseAarMetadata refuses
    // to link them into an app compiled against 36. This is
    // a compile-time floor only: targetSdk stays at
    // Flutter's value below, so no runtime behavior changes
    // (and minSdk's own story is the named 24→26 loss).
    compileSdk = 37
    // The NDK installed here (Flutter's default, 28.x, is not).
    ndkVersion = "30.0.16248370"

    // The native libraries (the Go core, Flutter's engine, the app's code)
    // are compressed inside the APK, as zip files are: a third of the
    // download (33 MB to about 14 MB for arm64). Android unpacks them when it
    // installs the app, which takes a little more room on the phone. The
    // files themselves do not change.
    packaging {
        jniLibs {
            useLegacyPackaging = true
            // Build 2069 (Psiphon transplant): libpgjni.so
            // ships BYTE-EXACT as ralysnd ships it — ralysnd's
            // APK carries the AAR's lib unstripped (sha256
            // 4f625112… in both), while AGP's strip task trims
            // 16 bytes and breaks the identity the transplant
            // exists to prove. Keep its symbols so the packaged
            // bytes equal ralysnd's exactly.
            keepDebugSymbols += "**/libpgjni.so"
            // Build 2072: the DNSTT and wstunnel helpers are
            // standalone executables staged as .so; they ship
            // byte-exact as vendored (engines/dnstt,
            // engines/wstunnel) so the packaged bytes can be
            // hash-verified against the recorded artifacts.
            keepDebugSymbols += "**/libdnstt.so"
            keepDebugSymbols += "**/libwstunnel.so"
            // Build 2075 sidecars: byte-exact like the 2072
            // pair (see the libxray note above).
            keepDebugSymbols += "**/libsingbox.so"
            keepDebugSymbols += "**/libmieru.so"
            keepDebugSymbols += "**/libdnscrypt.so"
            // Build 2129 (Lantern gomobile swap): the official
            // Lantern v10.0.5-beta.1 libgojni.so, renamed, and
            // its libc++ runtime ship BYTE-EXACT as extracted
            // from the official APK (trust gate:
            // build2129-phase0.md) — no strip.
            keepDebugSymbols += "**/liblantern_gojni.so"
            keepDebugSymbols += "**/libc++_shared.so"
            // Build 2129 (Leg 3): the Senpai scanner binary,
            // vendored byte-exact from the LML APK extract
            // (sha256 4ca1a8d9…; MIT, matinsenpai/senpaiscanner
            // — see SenpaiCore.kt) — no strip, so the packaged
            // bytes stay hash-verifiable against the extract.
            keepDebugSymbols += "**/libsenpai_lml.so"
            // Build 2182: libbox.so (from libs/libbox.aar,
            // sing-box 1.14.4; sha256 e9eee7ff… — see
            // libbox-plugin-src/README.md) ships from
            // jniLibs/arm64-v8a for the :bridge plugin
            // loader. The vendored .so is already stripped;
            // the keep is a guard so AGP never trims the
            // bytes the recorded sha256 is verified against.
            keepDebugSymbols += "**/libbox.so"
            // Build 2156 (URnetwork engine): the vendor SDK's
            // gomobile lib, shaded (go/ -> ur/, libgojni.so ->
            // liburcore.so, the 6 shared Java_go_* JNI exports
            // renamed to Java_ur_* with rebuilt hash tables —
            // build2156-progress.md), ships BYTE-EXACT as
            // patched: AGP's strip would trim bytes the
            // recorded sha256 (057bf715…) is verified against.
            keepDebugSymbols += "**/liburcore.so"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        // TODO: Specify your own unique Application ID (https://developer.android.com/studio/build/application-id.html).
        applicationId = "com.ralysnd.ember"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        // The core's aar is built for API 24 (gomobile bind -androidapi 24).
        // Build 2104: the floor rises to 26 — the WG Tunnel
        // backend (com.wgtunnel:backend 1.10.1, the AmneziaWG
        // engine since this build) requires minSdk 26. Named
        // loss, recorded in BUILD-LOG-2.md: devices on API
        // 24/25 (Android 7.x) can no longer install Ember.
        minSdk = maxOf(26, flutter.minSdkVersion)
        targetSdk = flutter.targetSdkVersion
        // Uses the version code from pubspec.yaml. When using split APKs, 1000 * ABI_VERSION
        // is added automatically by Flutter. (https://developer.android.com/studio/build/configure-apk-splits#configure-APK-versions)
        // You can force using the value of versionCode by specifying the `-P force-version-code-ignoring-abi=true`
        // flag during build.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    // Build 2180: the unit-test JVM needs the same egress proxy +
    // truststore as Gradle itself — the OkHttp trace test hits the
    // live network. Credentials come from the environment at
    // configuration time; nothing is written to this file.
    // (Robolectric was REMOVED 2026-12-09: two ~10 min runs both
    // failed fetching its android-all runtime through the egress
    // proxy — SocketException mid-transfer, then classMethod FAILED
    // even with the 151 MB jar pre-seeded in ~/.m2. Plain JUnit
    // only; the runtime-dependent paths are device-verification.)
    tasks.withType<Test> {
        val proxyRaw = System.getenv("https_proxy") ?: System.getenv("http_proxy")
        if (!proxyRaw.isNullOrBlank()) {
            val proxyUri = URI(proxyRaw)
            val proxyHost = proxyUri.host ?: ""
            val proxyPort = if (proxyUri.port > 0) proxyUri.port.toString() else ""
            val userInfo = proxyUri.userInfo?.split(":", limit = 2).orEmpty()
            systemProperty("https.proxyHost", proxyHost)
            systemProperty("https.proxyPort", proxyPort)
            systemProperty("http.proxyHost", proxyHost)
            systemProperty("http.proxyPort", proxyPort)
            if (userInfo.size == 2) {
                systemProperty("https.proxyUser", userInfo[0])
                systemProperty("https.proxyPassword", userInfo[1])
                systemProperty("http.proxyUser", userInfo[0])
                systemProperty("http.proxyPassword", userInfo[1])
            }
        }
        val truststore = File(System.getProperty("user.home"),
            "workspace/ember-app/toolchain/truststore.jks")
        if (truststore.exists()) {
            systemProperty("javax.net.ssl.trustStore", truststore.absolutePath)
            systemProperty("javax.net.ssl.trustStorePassword", "changeit")
        }
    }

    // (Build 2180: the packageDebugUnitTestForUnitTest wiring that
    // lived here went with Robolectric — plain JUnit needs no
    // Flutter-asset merge on the unit-test classpath.)

    signingConfigs {
        create("release") {
            if (!releaseKey.isEmpty) {
                storeFile = file(releaseKey.getProperty("storeFile"))
                storePassword = releaseKey.getProperty("storePassword")
                keyAlias = releaseKey.getProperty("keyAlias")
                keyPassword = releaseKey.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            // Signed with the release key; without key.properties (a fork,
            // a machine without the key) with the debug key, which cannot
            // update an installed release.
            signingConfig = signingConfigs.getByName(if (releaseKey.isEmpty) "debug" else "release")
            // Build 2028: the OpenVPN bridge resolves its Session
            // callbacks by name from native code; R8 must not strip
            // or rename them (it did in builds 2025-2027, removing
            // all nine — the connect-start SIGABRT; see
            // research_notes/re-2028-openvpn/report.md).
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}

dependencies {
    // The Go core: `gomobile bind -target=android -androidapi 24
    // -o app/android/app/libs/core.aar ./mobile` in core/ (see app/README.md).
    implementation(files("libs/core.aar"))
    // Build 2091: the Psiphon core is the ralysnd app's AAR
    // again (psiphontunnel-2.0.39-ns, sha256 426c0fda… —
    // the MLM transplant; see PsiphonVpnService and
    // mlm-psiphon-full-analysis.md §9). The 2089/2090
    // libpsiphonbox.so sidecar is retired from the start path
    // (its vendored build stays at
    // engines/psiphonbox/build-android/ as the documented
    // fallback); libs/psiphon.aar is restored.
    implementation(files("libs/psiphon.aar"))
    // Build 2156 (URnetwork engine): the URnetwork SDK
    // (com.bringyour.sdk, vendor AAR v2026.11.22, MPL-2.0),
    // shaded so its gomobile runtime coexists with the cores
    // above — classes go/ -> ur/, libgojni.so -> liburcore.so,
    // Java_go_* exports renamed (see build2156-progress.md).
    // Runs in the :urnetwork process (UrVpnService).
    implementation(files("libs/urnetwork.aar"))
    // Build 2182: the libbox AAR is NO LONGER on the main
    // classpath — its go.* classes in the main dex killed
    // Mozilla's core at startup (2182 cause). The AAR file
    // stays in libs/ as the BUILD INPUT for the plugin dex
    // (app/android/libbox-plugin-src/build-libbox-plugin.sh
    // extracts its classes.jar); libbox.so ships from
    // src/main/jniLibs/arm64-v8a instead.
    // (libs/libbox.aar intentionally NOT an implementation dep.)
    // Build 2123 (S-1): the classes the Psiphon AAR references but
    // does not contain — the wf.* JSON mini-library (extracted
    // byte-faithful from MLM 1.2.46) plus the R8 outline-host shims
    // and the ug.b NULL-sentinel shim. Without these, every Psiphon
    // start died with NoClassDefFoundError: Lwf/c (plan
    // psiphon-chain-fix-plan.md §3/S-1). Provenance and rebuild
    // steps: libs/wf-sources/PROVENANCE.md.
    implementation(files("libs/wf.jar"))
    // Build 2075: FileProvider for the in-app updater's install
    // intent. Pinned to the version in the offline Gradle cache
    // (1.13.1) — no new downloads.
    implementation("androidx.core:core-ktx:1.13.1")
    // Build 2180: the copied donor Cloudflare layer (arena module) is
    // OkHttp throughout (CfWorkers, PanelRegistry, WorkerRoute DNS,
    // CfFront socket factory, StudioHttpApi, UpdateNet, StoreNet) and
    // Gson for StudioHttpApi / MlmApiModels / StudioDtos
    // (@SerializedName). Donor versions (OkHttp 4.12.0, Gson 2.10.1).
    // Verified resolvable: Maven Central reachable from this VM and
    // CI has network; the local Gradle cache had neither.
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("com.google.code.gson:gson:2.10.1")
    // Build 2104: the WireGuard/AmneziaWG engine is WG Tunnel's
    // backend (github.com/wgtunnel/core, MIT), replacing the
    // hand-built libwg-go.so bridge over amneziawg-go v1.0.4
    // (builds 2040–2103). The backend's Go device is
    // amneziawg-go v3; its parser and Ember's state reads are
    // versioned together by the same project, which is the
    // property the old path lacked (see BUILD-LOG-2.md).
    // backend-android-jni carries the native libraries
    // (libam-go.so / libam.so / libam-quick.so); parser is the
    // .conf / ActiveConfig parser. Transitives (coroutines,
    // kermit, lifecycle-service, hevtunnel, libsu) resolve
    // from Maven Central / Google like everything else here.
    implementation("com.wgtunnel:backend:1.10.1")
    implementation("com.wgtunnel:backend-android-jni:1.10.1")
    implementation("com.wgtunnel:parser:1.10.1")
    // Build 2104: WgTunnelEngine.kt drives the backend's
    // suspend API from coroutines and writes its log through
    // kermit — both are the backend's own versions, declared
    // here because Ember code now names them directly.
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
    implementation("co.touchlab:kermit:2.2.0")
    // Build 2163: the first JVM unit-test source set in this
    // tree (src/test) — the EmberWarp honesty regression
    // lock (diagnosis-emberwarp-2162 §9.2). JUnit only; the
    // lock drives the pure parser/ledger/decision seams, no
    // Android runtime is exercised.
    testImplementation("junit:junit:4.13.2")
    // Build 2180: the real org.json for unit tests — the android.jar
    // stubs throw "not mocked" for every JSONObject method, so the
    // arena's JSON seams (Entry/Session round-trips, CfWorkers
    // binding builders, PanelRegistry records) are untestable without
    // it. Test scope only; the app still ships Android's org.json.
    testImplementation("org.json:json:20240303")
    // (Build 2180: Robolectric REMOVED 2026-12-09 — its android-all
    // runtime cannot be fetched through this VM's egress proxy;
    // see the testOptions note above. Plain JUnit only.)
}
