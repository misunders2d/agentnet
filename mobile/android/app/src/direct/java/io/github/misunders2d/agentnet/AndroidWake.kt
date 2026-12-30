package io.github.misunders2d.agentnet

import android.content.Context
import io.github.misunders2d.agentnet.core.core.App

// Default distribution has no messaging provider, receiver or scheduled work.
@Suppress("UNUSED_PARAMETER")
internal object AndroidWake {
    fun attach(context: Context, app: App) = Unit
    fun refresh(context: Context) = Unit
}
