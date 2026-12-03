// Package ui serves the local messenger: a conversation-first web page on a
// loopback address, backed by a Provider.
//
// The daemon hosts it over the installation's real data (`agentnet daemon
// --ui`, live.go): threads, sends and decisions go through the client's
// existing operations and rules. `agentnet ui --demo` serves the same page
// over invented data (fixture.go) for trying it out and for tests.
//
// The page gets changes pushed over one server-sent event stream that carries
// only a change counter; it never polls and events never carry content.
//
// # Map of this package
//
//   - server.go: [Server] and [New], the routes and their guard (exact Host
//     header, then the token turned into an HttpOnly cookie).
//   - ui.go: the [Provider] interface and the views it returns ([Overview],
//     [Thread]) and accepts ([Draft], [Action]).
//   - live*.go: [Live], the Provider over a real client.Agent, one file per
//     area (livedm.go, livegroup.go, livetopics.go, ...). It decides
//     nothing itself: every action is the client's existing operation.
//   - fixture.go, fixtureapp.go: the demo's invented data.
//   - static/ (package static): the embedded page bundle, also served by
//     the relay. static/skins/comic is built from web/.
//   - web/: the source of Comic, the default skin (React, web/src). Its
//     screens, shared foundation and ownership rules are in
//     web/CONTRACTS.md; read it before changing web/src. web/src/api.gen.ts
//     is generated from this package's types (TestTypeScriptViewTypes).
//   - testdata/: Node and browser checks driven by the *_test.go files;
//     *_rendered_test.go run a real browser.
//
// Retired: static/app.js, lenses.js, app.css and default.html are the old
// bundled app. They are not shipped or served (server_test.go,
// static/static_test.go) and stay only for their tests; .rgignore hides
// them from searches. Do not copy from them or reference them.
package ui
