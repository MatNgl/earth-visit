// L'eau vue de près : rides calées au sol, reflet du ciel et du soleil, bateaux aux vraies couleurs.
// Remplace le calcul de Cesium, trop imprécis sous 100 km : il dessine de grandes plaques blanches et des raccords.
import { Cartesian4, Math as CMath, PixelDatatype, PixelFormat, Sampler, ShaderSource, Texture, TextureMinificationFilter, TextureWrap } from 'cesium'

/** Côté du motif, en mètres. La taille de chaque ride en est un diviseur entier, sinon les dalles ne se raccordent pas. */
const PATCH = 4096
const FADE = 900 // ms, apparition des vagues quand le contour exact arrive

const OCEAN = `
// Les pentes sont calculées avant le test « y a-t-il de l'eau ? » : sinon la carte graphique ferait tout ce calcul
// sur la terre ferme aussi.
vec3 evRipple(vec2 m, vec4 grad, float count, vec2 drift) {
  float k = count / ${PATCH}.0;
  return textureGrad(u_oceanNormalMap, (m + drift * u_evTime.x) * k, grad.xy * k, grad.zw * k).xyz * 2.0 - 1.0;
}

vec4 evWater(vec3 positionEC, mat3 enuToEye, vec4 photo, float mask, vec4 grad) {
  float d = length(positionEC);
  vec3 V = -positionEC / d;
  vec3 up = enuToEye[2];
  vec2 m = u_evSea.xy + v_textureCoordinates.xy * u_evSea.zw;

  vec2 slope = evRipple(m, grad, 173.0, vec2(0.55, 0.30)).xy * 0.26
    + evRipple(m, grad, 61.0, vec2(-0.70, 0.45)).xy * 0.26
    + evRipple(m, grad, 19.0, vec2(0.90, -1.10)).xy * 0.18
    + evRipple(m, grad, 7.0, vec2(-1.30, -0.80)).xy * 0.12;
  vec3 n = normalize(enuToEye * vec3(slope, 1.0));
  // Vue rasante : une ride tournée vers l'arrière ne se voit pas, on la redresse.
  n = normalize(n + V * max(0.0, 0.02 - dot(n, V)));

  vec3 L = czm_lightDirectionEC;
  float day = smoothstep(-0.10, 0.16, dot(up, L));

  // Un bateau, un quai flottant : bien plus clair que l'eau. On lui retire la teinte posée par worker/water.js.
  float light = dot(photo.rgb, vec3(0.30, 0.59, 0.11));
  float solid = smoothstep(0.34, 0.46, light) * (1.0 - smoothstep(2500.0, 6000.0, d));
  vec3 bare = clamp((photo.rgb - vec3(0.050, 0.165, 0.210)) / 0.44, 0.0, 1.0);
  // La teinte exacte dépend des réglages de la photo : on adoucit la dominante qui resterait.
  bare = mix(vec3(dot(bare, vec3(0.30, 0.59, 0.11))), bare, 0.4) * 0.94;

  vec3 R = reflect(-V, n);
  vec3 sky = mix(vec3(0.66, 0.77, 0.87), vec3(0.20, 0.40, 0.66), sqrt(clamp(dot(R, up), 0.0, 1.0)));
  float fresnel = 0.02 + 0.98 * pow(1.0 - clamp(dot(n, V), 0.0, 1.0), 5.0);
  vec3 c = photo.rgb * (1.0 + 0.9 * (dot(n, L) - dot(up, L)) * day);
  c = mix(c, sky * day, min(fresnel, 0.55) * 0.62);
  // Éclats du soleil : vifs de près, étalés au loin pour ne pas scintiller.
  float wide = smoothstep(400.0, 12000.0, d);
  float glint = pow(max(dot(R, L), 0.0), mix(180.0, 26.0, wide)) * mix(0.55, 0.10, wide);
  c += vec3(1.0, 0.94, 0.80) * glint * day;

  c = mix(photo.rgb, c, mask);
  c = mix(c, bare, solid * mask);
  return vec4(c, photo.a);
}
`

const TEST = 'if (mask > 0.0)'
const CALL = 'color = computeWaterColor(v_positionEC, textureCoordinates, enuToEye, color, mask, fade);'

/** Glisse notre eau dans le programme du sol de Cesium. */
export function withSea(source) {
  const sources = source.sources.map((text) => {
    if (!text.includes(CALL)) return text
    return text
      .replace('void main()', `#ifdef SHOW_OCEAN_WAVES
uniform vec4 u_evSea;
uniform vec4 u_evTime;
${OCEAN}
#endif
void main()`)
      .replace(TEST, `#ifdef SHOW_OCEAN_WAVES
    vec4 evGrad = vec4(dFdx(v_textureCoordinates.xy), dFdy(v_textureCoordinates.xy)) * u_evSea.zwzw;
#endif
    ${TEST}`)
      // Près du sol (brume active), notre eau seule. Plus haut, elle laisse peu à peu la place à celle de Cesium.
      .replace(CALL, `#ifdef SHOW_OCEAN_WAVES
        vec4 evNear = evWater(v_positionEC, enuToEye, color, mask * u_evTime.y, evGrad);
#ifndef FOG
        evNear = mix(evNear, computeWaterColor(v_positionEC, textureCoordinates, enuToEye, color, mask, fade), smoothstep(120000.0, 400000.0, czm_eyeHeight));
#endif
        color = evNear;
#else
        ${CALL}
#endif`)
  })
  return new ShaderSource({ sources, defines: source.defines })
}

/** Position d'une dalle dans le motif des vagues : [départ x, départ y, largeur, hauteur], en mètres. */
export function seaFrame({ west, south, east, north }, latitude, out = {}) {
  // Une seule échelle pour toutes les dalles affichées : elles se raccordent exactement.
  const kx = 6378137 * Math.cos(CMath.toRadians(Math.round(CMath.toDegrees(latitude) / 10) * 10))
  const wrap = (v) => ((v % PATCH) + PATCH) % PATCH
  out.x = wrap(west * kx)
  out.y = wrap(south * 6367000)
  out.z = (east - west) * kx
  out.w = (north - south) * 6367000
  return out
}

/** Fournit à chaque dalle dessinée la position de ses vagues et son contour exact dès qu'il est connu. */
export class Sea {
  #ripples = null
  #start = performance.now()

  constructor(scene) {
    this.scene = scene
    const { context } = scene
    this.full = this.#mask(context, new Uint8Array([255]))
    this.none = this.#mask(context, new Uint8Array([0]))
  }

  #mask(context, bytes) {
    const side = Math.sqrt(bytes.length)
    return new Texture({
      context, pixelFormat: PixelFormat.LUMINANCE, pixelDatatype: PixelDatatype.UNSIGNED_BYTE, flipY: false,
      source: { width: side, height: side, arrayBufferView: bytes },
    })
  }

  /** Contour exact le plus proche : celui de la dalle, ou celui du parent dont elle est tirée. */
  #shore(tile) {
    for (let t = tile; t && t.level > 12; t = t.parent) {
      const shore = t.data?.terrainData?.shore
      if (shore) return { shore, from: t }
    }
    return null
  }

  dress(tile, map) {
    const { properties } = map
    if (!map.u_evSea) {
      properties.evSea = new Cartesian4()
      properties.evTime = new Cartesian4()
      map.u_evSea = function () {
        return this.properties.evSea
      }
      map.u_evTime = function () {
        return this.properties.evTime
      }
    }
    const now = performance.now()
    seaFrame(tile.rectangle, this.scene.camera.positionCartographic.latitude, properties.evSea)
    properties.evTime.x = ((now - this.#start) / 1000) % 100000
    properties.evTime.y = 1

    const found = this.#shore(tile)
    if (found) {
      const { shore, from } = found
      const one = shore.bytes.length === 1
      shore.texture ??= one ? (shore.bytes[0] ? this.full : this.none) : this.#mask(this.scene.context, shore.bytes)
      shore.seen ??= now
      properties.waterMask = shore.texture
      const [a, b] = [tile.rectangle, from.rectangle]
      const w = (a.east - a.west) / (b.east - b.west)
      const h = (a.north - a.south) / (b.north - b.south)
      Cartesian4.fromElements((a.west - b.west) / (b.east - b.west), (a.south - b.south) / (b.north - b.south), w, h, properties.waterMaskTranslationAndScale)
      // Au large, le contour approché disait déjà juste : rien à fondre.
      if (!shore.known) properties.evTime.y = Math.min(1, (now - shore.seen) / FADE)
    }

    const ripples = properties.oceanNormalMap
    if (ripples && ripples !== this.#ripples && ripples !== this.scene.context.defaultNormalTexture) {
      this.#ripples = ripples
      ripples.generateMipmap()
      ripples.sampler = new Sampler({
        wrapS: TextureWrap.REPEAT, wrapT: TextureWrap.REPEAT, minificationFilter: TextureMinificationFilter.LINEAR_MIPMAP_LINEAR, maximumAnisotropy: 4,
      })
    }
  }
}
