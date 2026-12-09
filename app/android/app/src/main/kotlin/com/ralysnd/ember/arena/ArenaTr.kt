package com.ralysnd.ember.arena

/**
 * B2180 shim (B-10): the donor's `store.tr(fa, en)` picked the string by the
 * app locale. Ember's UI is English, so the arena always takes the English
 * text. All `tr(...)` call sites in copied files stay byte-identical.
 */
fun tr(fa: String, en: String): String = en
