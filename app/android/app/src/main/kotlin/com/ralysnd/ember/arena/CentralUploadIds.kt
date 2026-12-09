package com.ralysnd.ember.arena

// B2180 stub for donor data/studio/central/CentralAndroid.kt (B-9).
// Only CentralUploadIds is copied; the whole data/studio/central/ package
// (Central, CentralRegistry, CentralFiles, CentralEngine, CentralDoc,
// GatewayView) is NOT copied. forUpload() returns emptyList() when there is no
// studio mark, and throws the donor's own GatewayException when the mark is
// non-empty — the donor's own refusal rule when the Studio list cannot be read
// (uploading without it would cut those people off).
object CentralUploadIds {
    // Donor signature kept: forUpload(context, account, script, studioMark, now).
    // Without the central package there is no local file / registry to read, so
    // the only safe answers are the donor's own two fallbacks.
    fun forUpload(
        context: android.content.Context,
        account: CloudAccount,
        script: String,
        studioMark: String,
        now: Long = System.currentTimeMillis()
    ): List<String> {
        if (studioMark.isBlank()) return emptyList()
        throw GatewayException(
            fa = "This account's Config Studio list could not be read; uploading the Worker " +
                "would have cut those people off, so nothing was changed. " +
                "Open Config Studio once, then retry.",
            en = "This account's Config Studio list could not be read; uploading the Worker " +
                "would have cut those people off, so nothing was changed. " +
                "Open Config Studio once, then retry."
        )
    }
}
