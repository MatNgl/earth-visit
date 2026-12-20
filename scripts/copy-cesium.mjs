// Copie les fichiers statiques de Cesium (workers, textures) dans public/cesium.
import { cp } from 'node:fs/promises'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const from = `${root}node_modules/cesium/Build/Cesium`
const to = `${root}public/cesium`
const { version } = JSON.parse(readFileSync(`${root}node_modules/cesium/package.json`, 'utf8'))
const stamp = `${to}/.version`

if (!existsSync(stamp) || readFileSync(stamp, 'utf8') !== version) {
  rmSync(to, { recursive: true, force: true })
  mkdirSync(to, { recursive: true })
  // cpSync échoue sous Windows quand le chemin contient un accent ; la version asynchrone non.
  for (const dir of ['Assets', 'ThirdParty', 'Workers']) {
    await cp(`${from}/${dir}`, `${to}/${dir}`, { recursive: true })
  }
  writeFileSync(stamp, version)
  console.log(`Cesium ${version} copié dans public/cesium`)
}
