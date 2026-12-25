# Time zones for the AppImage

The AppImage carries Ubuntu 22.04's ICU, whose time zone data is from 2021. It
does not know zones named since (Europe/Kyiv, America/Ciudad_Juarez,
America/Coyhaique): WebKit then shows UTC. It also misses later rule changes,
such as Mexico ending summer time. `linux.rs` (`configure_zones`) points ICU at
these files instead; the computer's own zone setting still decides which one
is used.

Unchanged from https://github.com/unicode-org/icu-data, `tzdata/icunew/2026f/44/le`
at commit 6eac2f4d349d9f4a0825103bb41845d8e5ab7add (Unicode License; the time
zone database itself is in the public domain). To update, replace all four files
with a newer release's and change the version here.
