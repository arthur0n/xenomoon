// Type of the page bundle's compile-time constant (#132). This file has no import and no export, so
// the type checker reads it as a script and the name below is global; nothing imports or runs it.
// Vite replaces every use of the name with the build id (ui/app/vite.config.js `define`), the same id
// the server reads with readBuildId() of ui/server/core/app-build.js; null when the build was started
// without one. Outside a Vite bundle (node tests) the name does not exist: read it behind
// `typeof __XENOMOON_BUILD_ID__ === "string"`.

/** @type {string | null} */
var __XENOMOON_BUILD_ID__;
