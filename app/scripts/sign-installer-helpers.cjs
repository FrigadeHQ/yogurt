// electron-builder afterPack, Windows releases: the installer carries a few small libraries for its own use (NSIS
// plugins such as System.dll and nsis7z.dll, unpacked to a temporary folder while it runs). electron-builder signs the
// app, the installer and the uninstaller but not these, and Microsoft's Store policy 10.2.9 wants every program file
// signed. They are signed here, where electron-builder keeps them, before it builds the installer and the uninstaller
// from them: the same signing as everything else (packager.signIf), and nothing a person sees changes.
// scripts/installer-signed-check.mjs then looks inside the built installer.
const { existsSync, readdirSync } = require('node:fs')
const { basename, dirname, join } = require('node:path')

/** the installer is built with NSIS's Unicode plugins (electron-builder's default; nsis.unicode is not set) */
const PLUGIN_ARCH = 'x86-unicode'

/** every plugin library under these folders that an installer could carry */
function pluginDlls(roots) {
  const out = []
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, e.name)
      if (e.isDirectory()) walk(path)
      else if (basename(dir).toLowerCase() === PLUGIN_ARCH && e.name.toLowerCase().endsWith('.dll')) out.push(path)
    }
  }
  for (const root of roots) if (existsSync(root)) walk(root)
  return out.sort()
}

/** where makensis takes plugins from: NSIS's own folder and electron-builder's extra plugins (both downloaded once, then cached) */
async function pluginRoots(packager) {
  // not part of electron-builder's public API: test/signInstallerHelpers.test.ts fails if an update moves these
  const tools = require('app-builder-lib/out/toolsets/windows')
  const version = packager.config.toolsets?.nsis
  const nsis = packager.config.nsis ?? {}
  const makensis = await tools.getMakeNsisPath(version, nsis.customNsisBinary)
  return [makensis.env?.NSISDIR ?? dirname(makensis.path), await tools.getNsisPluginsPath(version, nsis.customNsisResources)]
}

async function signInstallerHelpers(context, roots) {
  const packager = context.packager
  // a build that isn't signed (a preview, a test, a build at home) stays as it is
  if (context.electronPlatformName !== 'win32' || !packager.platformSpecificBuildOptions.azureSignOptions) return []
  const dlls = pluginDlls(roots ?? await pluginRoots(packager))
  // none found means electron-builder keeps them somewhere new: better to stop here than ship them unsigned
  if (!dlls.length) throw new Error("the installer's own libraries (NSIS plugins) were not found, so they can't be signed (scripts/sign-installer-helpers.cjs)")
  for (const dll of dlls) {
    if (!(await packager.signIf(dll))) throw new Error(`${dll} was not signed (scripts/sign-installer-helpers.cjs)`)
  }
  console.log(`  • signed the installer's own libraries  count=${dlls.length}`)
  return dlls
}

module.exports = signInstallerHelpers
module.exports.pluginDlls = pluginDlls
module.exports.pluginRoots = pluginRoots
