// Charge, affiche et libère les quartiers 3D autour du visiteur.
import {
  Axis, BoundingSphere, Cartesian2, Cartesian3, Cartesian4, Cartographic, CustomShader, Intersect, LightingModel, Math as CMath, Model,
  Transforms, UniformType, VaryingType,
} from 'cesium'
import { inFrance } from './data/sources.js'
import { latToY, lonToX, smoothstep, xToLon, yToLat } from './geo.js'
import { WAVE, byUrgency, tileSpan, toRetire } from './quarters.js'
import { cityPool } from './workers.js'

const Z = 15
const CEILING = 9000
/** Au-delà de cette distance, un quartier ne se distingue plus de la photo du sol : on le retire sans le montrer. */
const FORGET = 26000
/** En voyage, rien ne part vers la carte graphique plus haut que ça : la caméra file et la ville ne se verrait pas. */
const DESCENT = 300000
/** Quartiers gardés en plus de ceux qu'on demande, pour revenir sur ses pas sans rien recharger. */
const SPARE = 20
const FADE = 0.45 // secondes, passage d'une version d'un quartier à la suivante
const SINK = 0.6 // secondes, disparition d'un quartier

const VERTEX = `
void vertexMain(VertexInput vsInput, inout czm_modelVertexOutput vsOutput) {
  v_evFacade = vsInput.attributes.facade;
  v_evTint = vsInput.attributes.tint;
  v_evNormal = vsInput.attributes.normalMC;
  vec4 f = vsInput.attributes.facade;
  vec3 p = vsInput.attributes.positionMC;
  // Le vent remue le haut des arbres.
  if (f.z > 1.5 && f.z < 2.5) {
    float t = czm_frameNumber * 0.018 + f.w * 40.0;
    vsOutput.positionMC.xy += vec2(sin(t + p.x * 0.05), cos(t * 0.83 + p.y * 0.05)) * 0.016 * clamp(f.y, 0.0, 14.0);
  }
  // La ville pousse en vague depuis le point regardé (u_wave : centre, rayon atteint, largeur du front).
  // Devant le front, tout reste caché sous le sol.
  float k = smoothstep(0.0, 1.0, (u_wave.z - distance(p.xy, u_wave.xy)) / u_wave.w);
  vsOutput.positionMC.z -= max(f.y, 0.0) * (1.0 - u_grow * k) + 12.0 * (1.0 - smoothstep(0.0, 0.1, k));
}`

// Types de surface (v_evFacade.z) : 0 toit photo, 1 mur, 2 feuillage, 3 matière unie, 4 tranche de terrain, 5 hangar, 6 brisis d'ardoise,
// 7 mur d'un centre ancien.
const FRAGMENT = `
float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

float cloud(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec2 k = i.xy + i.z * vec2(37.0, 17.0);
  vec4 a = vec4(h21(k), h21(k + vec2(1.0, 0.0)), h21(k + vec2(0.0, 1.0)), h21(k + 1.0));
  k += vec2(37.0, 17.0);
  vec4 b = vec4(h21(k), h21(k + vec2(1.0, 0.0)), h21(k + vec2(0.0, 1.0)), h21(k + 1.0));
  vec4 m = mix(a, b, f.z);
  return mix(mix(m.x, m.y, f.x), mix(m.z, m.w, f.x), f.y);
}

// Rectangle lissé : 1 à l'intérieur de [lo, hi], 0 dehors.
float pane2(vec2 f, vec2 lo, vec2 hi, vec2 w) {
  vec2 a = smoothstep(lo - w, lo + w, f) * (1.0 - smoothstep(hi - w, hi + w, f));
  return a.x * a.y;
}

vec3 toLinear(vec3 c) { return pow(c, vec3(2.2)); }

void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
  // Deux versions d'un quartier se fondent point par point : chaque pixel montre l'une ou l'autre, jamais un trou.
  if (u_fade < 1.0) {
    float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    if (u_fade > 0.0 ? grain >= u_fade : grain < -u_fade) discard;
  }
  vec3 n = normalize(v_evNormal);
  float sun = max(dot(n, u_sun), 0.0);
  float day = smoothstep(-0.10, 0.16, u_sun.z);
  // Lumière directe chaude quand le soleil est bas, ciel bleuté dans les ombres.
  vec3 warm = mix(vec3(1.25, 0.72, 0.42), vec3(1.06, 1.0, 0.93), smoothstep(0.02, 0.45, u_sun.z));
  vec3 light = mix(vec3(0.05, 0.06, 0.10), vec3(0.46, 0.50, 0.57) + warm * sun * 0.72, day);
  float kind = v_evFacade.z;
  float seed = v_evFacade.w;
  vec3 glow = vec3(0.0);
  vec3 c;

  if (kind < 0.5) {
    // Toit : la photo aérienne elle-même, à peine modelée par la pente. 1,26 suit la luminosité du sol alentour.
    c = min(material.diffuse * 1.26, vec3(1.0)) * mix(vec3(0.06, 0.07, 0.11), vec3(0.80 + 0.30 * sun) * mix(vec3(1.0), warm, 0.35), day);
  } else if (kind < 1.5 || kind > 5.5) {
    bool attic = kind > 5.5 && kind < 6.5;
    bool old = kind > 6.5;
    vec2 edge = fsInput.attributes.texCoord_0;
    float style = attic ? 0.1 : h21(vec2(seed * 53.0, 5.0)) * (old ? 0.5 : 1.0);
    float storey = mix(2.75, 3.6, h21(vec2(seed * 17.0, 9.0)));
    float y = v_evFacade.y;
    vec2 cell = vec2(v_evFacade.x, attic ? y / 3.0 : y / storey);
    vec2 f = fract(cell);
    vec2 w = max(fwidth(cell), vec2(1e-4));
    float blur = smoothstep(0.25, 0.75, max(w.x, w.y));
    vec2 id = floor(cell) + floor(seed * 911.0);
    float pick = h21(id);
    bool glassy = !old && v_evTint.b - v_evTint.r > 0.055;
    vec3 wall = toLinear(v_evTint) * (0.90 + 0.16 * h21(vec2(seed, 3.0)));
    float pane = 0.0;
    float cover = 0.16;
    vec3 frame = wall;
    float reflect_ = 0.25 + 0.5 * pick;

    if (glassy) {
      // Tours : murs-rideaux, bandeaux ou lames verticales.
      float s = h21(vec2(seed * 71.0, 2.0));
      vec2 lo = s < 0.4 ? vec2(0.05, 0.08) : s < 0.7 ? vec2(-0.1, 0.26) : vec2(0.20, 0.03);
      vec2 hi = s < 0.4 ? vec2(0.95, 0.95) : s < 0.7 ? vec2(1.1, 0.92) : vec2(0.84, 0.99);
      pane = pane2(f, lo, hi, w);
      cover = (min(hi.x, 1.0) - max(lo.x, 0.0)) * (hi.y - lo.y);
      reflect_ = 0.55 + 0.35 * pick + 0.25 * max(n.z + 0.5 - abs(n.x), 0.0);
    } else if (style < 0.26) {
      // Fenêtres hautes à encadrement clair, appui et parfois volets.
      pane = pane2(f, vec2(0.33, 0.20), vec2(0.67, 0.80), w);
      float surround = pane2(f, vec2(0.28, 0.14), vec2(0.72, 0.86), w) - pane;
      frame = mix(wall, min(wall * 1.5 + 0.04, vec3(0.9)), surround);
      // Balcon filant en fer forgé à certains étages, garde-corps aux autres fenêtres.
      float level = floor(cell.y);
      float iron = (level == 2.0 || level == 5.0) && old && !attic ? step(0.45, h21(vec2(seed, 14.0))) : 0.0;
      float rail = mix(pane2(f, vec2(0.31, 0.16), vec2(0.69, 0.40), w), pane2(f, vec2(-0.1, 0.10), vec2(1.1, 0.36), w), iron);
      rail *= (0.45 + 0.55 * step(0.5, fract(cell.x * 9.0))) * (1.0 - blur) * step(0.3, h21(vec2(seed, 15.0)));
      frame = mix(frame, vec3(0.03, 0.035, 0.04), rail * 0.75);
      cover = 0.20;
    } else if (style < 0.50) {
      // Volets battants, un sur quatre est fermé.
      float hue = h21(vec2(seed * 37.0, 1.0));
      vec3 shutter = hue < 0.25 ? vec3(0.10, 0.20, 0.16) : hue < 0.5 ? vec3(0.22, 0.34, 0.44) : hue < 0.75 ? vec3(0.62, 0.60, 0.55) : vec3(0.26, 0.13, 0.08);
      float shut = step(0.76, h21(id + 3.0));
      pane = pane2(f, vec2(0.36, 0.22), vec2(0.64, 0.78), w);
      float leaf = pane2(f, vec2(0.18, 0.21), vec2(0.82, 0.79), w);
      frame = mix(wall, shutter, (leaf - pane) * (1.0 - blur * 0.6));
      pane *= 1.0 - shut;
      frame = mix(frame, shutter, shut * leaf);
      cover = 0.14;
    } else if (style < 0.66) {
      // Bandeaux vitrés continus des années soixante.
      pane = pane2(f, vec2(-0.1, 0.34), vec2(1.1, 0.80), w);
      pane *= 1.0 - 0.8 * pane2(f, vec2(-0.02, 0.3), vec2(0.06, 0.84), w);
      frame = mix(wall, wall * 0.74, smoothstep(0.80, 0.84, f.y));
      cover = 0.42;
    } else if (style < 0.84) {
      // Balcons : dalle claire, garde-corps, baie en retrait.
      bool loggia = mod(floor(cell.x) + floor(seed * 7.0), 3.0) < 1.5;
      pane = loggia ? pane2(f, vec2(0.12, 0.10), vec2(0.88, 0.82), w) : pane2(f, vec2(0.36, 0.34), vec2(0.66, 0.76), w);
      if (loggia) {
        float rail = pane2(f, vec2(0.04, 0.04), vec2(0.96, 0.36), w);
        vec3 guard = h21(vec2(seed, 8.0)) > 0.5 ? wall * 1.12 : vec3(0.20, 0.23, 0.26);
        frame = mix(wall * 0.80, guard, rail);
        pane *= 1.0 - rail * 0.85;
      }
      frame = mix(frame, min(wall * 1.35, vec3(0.9)), smoothstep(0.93, 0.95, f.y));
      cover = 0.26;
    } else {
      // Petites ouvertures irrégulières, certaines murées.
      float off = (h21(id + 11.0) - 0.5) * 0.22;
      pane = pane2(f - vec2(off, 0.0), vec2(0.38, 0.32), vec2(0.62, 0.72), w) * step(0.22, h21(id + 5.0));
      cover = 0.08;
    }

    // Rez-de-chaussée commerçant dans les rues denses.
    float shop = attic || glassy ? 0.0 : step(0.52, h21(vec2(seed * 23.0, 4.0))) * step(0.0, cell.y) * step(cell.y, 1.0);
    if (shop > 0.5) {
      float hue = h21(vec2(floor(v_evFacade.x / 3.0), seed * 99.0));
      vec3 sign_ = hue < 0.3 ? vec3(0.30, 0.06, 0.05) : hue < 0.55 ? vec3(0.04, 0.13, 0.12) : hue < 0.8 ? vec3(0.08, 0.10, 0.16) : vec3(0.55, 0.44, 0.22);
      pane = pane2(f, vec2(0.05, 0.06), vec2(0.95, 0.70), w);
      frame = mix(wall * 0.72, sign_, pane2(f, vec2(-0.1, 0.74), vec2(1.1, 0.92), w));
    }

    if (y < 0.0 && !attic) { pane = 0.0; cover = 0.0; }
    pane = mix(pane, cover, blur);
    if (!attic && edge.x > 0.25 && edge.x < 50.0 && edge.x < 0.5) pane = 0.0;

    vec3 window = mix(vec3(0.028, 0.038, 0.052), vec3(0.19, 0.235, 0.28), reflect_);
    // Rideaux clairs derrière quelques vitres.
    window = mix(window, vec3(0.34, 0.32, 0.28), step(0.80, h21(id + 13.0)) * (glassy ? 0.0 : 0.55));
    c = mix(frame, window, pane * 0.92);

    // Corniche au sommet, chaînage aux angles, légère patine verticale.
    if (!attic && edge.x < 50.0) {
      float top_ = 1.0 - smoothstep(0.42, 0.52, edge.x);
      c = mix(c, min(wall * 1.28 + 0.02, vec3(0.92)), top_ * (glassy ? 0.4 : 0.85));
      c *= 1.0 - 0.28 * (smoothstep(0.50, 0.56, edge.x) - smoothstep(0.75, 1.1, edge.x));
      if (!glassy && style < 0.5) c = mix(c, c * 1.16, step(edge.y, 0.45) * step(0.5, fract(y * 1.3)));
    }
    c *= light * mix(0.55, 1.0, smoothstep(-1.0, 8.0, attic ? 8.0 : y));
    float lit = step(glassy ? 0.48 : 0.60, h21(id + 7.0));
    vec3 lamp = mix(vec3(1.0, 0.62, 0.27), vec3(0.95, 0.88, 0.74), step(0.72, h21(id + 17.0)));
    glow = lamp * pane * mix(shop > 0.5 ? 1.0 : lit, 0.16, blur) * 0.75;
    // Halo des lampadaires au pied des murs.
    if (!attic) glow += vec3(1.0, 0.58, 0.24) * exp(-max(y, 0.0) / 5.0) * 0.07;
    glow *= 1.0 - day;
  } else if (kind < 2.5) {
    vec3 p = fsInput.attributes.positionMC;
    float texel = length(fwidth(p));
    float near = 1.0 - smoothstep(0.15, 0.9, texel);
    float mass = cloud(p * 1.1 + seed * 31.0);
    float leaves = cloud(p * 4.3 + seed * 57.0);
    // Le contour du feuillage est ajouré : on voit des feuilles, pas un volume lisse.
    float facing = abs(dot(normalize(fsInput.attributes.normalEC), normalize(fsInput.attributes.positionEC)));
    if (near > 0.05 && leaves * 0.62 + mass * 0.38 < (1.0 - smoothstep(0.0, 0.62, facing)) * 0.72 * near) discard;
    vec3 leaf = toLinear(v_evTint) * 1.55;
    // Creux sombres entre les masses, pointes claires au soleil.
    leaf *= mix(1.0, mix(0.42, 1.5, mass * 0.55 + leaves * 0.45), near);
    leaf += vec3(0.05, 0.07, 0.01) * smoothstep(0.62, 0.95, leaves) * sun * near;
    c = leaf * mix(0.5, 1.15, smoothstep(0.0, 8.0, v_evFacade.y)) * (light + 0.12 * day);
  } else if (kind < 3.5) {
    // Pierre, métal, cheminées : teinte unie, légèrement usée.
    vec3 p = fsInput.attributes.positionMC;
    float grain = h21(floor(p.xy * 0.9 + p.z * 0.7));
    c = toLinear(v_evTint) * (0.93 + 0.14 * grain) * light * 1.06;
    glow = toLinear(v_evTint) * vec3(1.0, 0.74, 0.42) * 0.42 * step(8.9, fsInput.attributes.texCoord_0.x) * (1.0 - day);
  } else if (kind < 4.5) {
    // Tranche d'un morceau de terrain : des strates, d'épaisseur v_evFacade.w.
    vec2 q = vec2(v_evFacade.x, v_evFacade.y) / max(v_evFacade.w, 1.0);
    float bed = q.y + 0.35 * cloud(vec3(q.x * 0.35, q.y * 0.5, 1.0)) + 0.12 * cloud(vec3(q * 2.1, 5.0));
    float tone = h21(vec2(floor(bed), 3.0));
    float soft = max(fwidth(bed), 1e-4);
    float joint = smoothstep(0.0, 0.10 + soft, fract(bed));
    c = toLinear(v_evTint) * mix(0.78, 1.22, tone) * mix(0.72, 1.0, joint) * light;
  } else {
    // Hangars : bardage nervuré, portes de quai, bandeau haut.
    vec2 q = vec2(v_evFacade.x * 3.0, v_evFacade.y);
    float ribs = 0.94 + 0.06 * step(0.5, fract(q.x * 2.0)) * (1.0 - smoothstep(0.2, 0.7, fwidth(q.x * 2.0)));
    vec3 skin = toLinear(v_evTint) * ribs;
    vec2 door = vec2(fract(v_evFacade.x / 3.0), v_evFacade.y / 4.2);
    vec2 dw = max(fwidth(vec2(v_evFacade.x / 3.0, v_evFacade.y / 4.2)), vec2(1e-4));
    float gate = pane2(door, vec2(0.2, -0.2), vec2(0.8, 0.95), dw) * step(0.45, h21(vec2(floor(v_evFacade.x / 3.0), seed * 77.0)));
    skin = mix(skin, skin * 0.5, gate * 0.8);
    float band = fsInput.attributes.texCoord_0.x;
    vec3 trim = h21(vec2(seed, 6.0)) > 0.5 ? vec3(0.10, 0.20, 0.36) : vec3(0.38, 0.10, 0.07);
    skin = mix(skin, trim, (1.0 - smoothstep(0.9, 1.0, band)) * step(0.35, h21(vec2(seed, 12.0))));
    c = skin * light * mix(0.6, 1.0, smoothstep(-1.0, 5.0, v_evFacade.y));
    glow = vec3(1.0, 0.7, 0.4) * exp(-max(v_evFacade.y, 0.0) / 4.0) * 0.07 * (1.0 - day);
  }
  material.diffuse = c + glow;
}`

let serial = 0

/** Solide affiché avec les matières du site. `grow` : 0 s'il doit sortir de terre, 1 s'il est déjà debout. */
export async function solid(glb, modelMatrix, grow) {
  const shader = new CustomShader({
    lightingModel: LightingModel.UNLIT,
    uniforms: {
      u_grow: { type: UniformType.FLOAT, value: grow },
      u_sun: { type: UniformType.VEC3, value: new Cartesian3(0.4, -0.5, 0.75) },
      u_wave: { type: UniformType.VEC4, value: new Cartesian4(0, 0, 1e7, 1) },
      u_fade: { type: UniformType.FLOAT, value: 1 },
    },
    varyings: { v_evFacade: VaryingType.VEC4, v_evTint: VaryingType.VEC3, v_evNormal: VaryingType.VEC3 },
    vertexShaderText: VERTEX,
    fragmentShaderText: FRAGMENT,
  })
  const model = await Model.fromGltfAsync({
    gltf: glb,
    // Sans adresse distincte, Cesium réutilise la géométrie du premier solide pour tous les autres.
    basePath: `solide/${++serial}/`,
    modelMatrix,
    upAxis: Axis.Z,
    forwardAxis: Axis.X,
    customShader: shader,
    incrementallyLoadTextures: false,
    allowPicking: false,
    // Nos matières calculent leur propre lumière : sans ceci, Cesium relit la carte graphique pour chaque solide.
    environmentMapOptions: { enabled: false },
  })
  return { model, shader }
}

/** Direction du soleil dans un repère local est/nord/haut. */
export function localSun(frame, sunWC, out) {
  out.x = frame[0] * sunWC.x + frame[1] * sunWC.y + frame[2] * sunWC.z
  out.y = frame[4] * sunWC.x + frame[5] * sunWC.y + frame[6] * sunWC.z
  out.z = frame[8] * sunWC.x + frame[9] * sunWC.y + frame[10] * sunWC.z
  return out
}

export class City3D {
  enabled = true
  covered = false
  /** [longitude, latitude] de la destination : ses quartiers se construisent pendant le voyage. */
  goal = null
  count = 0
  #chunks = new Map()
  /** Versions affichées ou en cours d'envoi : { model, shader, sphere, seen }. */
  #layers = new Set()
  /** Quartiers fabriqués par les workers, en attente d'envoi à la carte graphique. */
  #built = []
  #trash = []
  #raising = false
  #loading = 0
  #since = 0
  #wanted = new Map()
  #centre = null
  #sun = new Cartesian3(0, 0, 1)
  #sharpNow = false

  constructor(scene, surface) {
    this.scene = scene
    this.surface = surface
    const memory = navigator.deviceMemory ?? 8
    const phone = matchMedia('(pointer: coarse)').matches
    const light = phone || memory < 4
    this.limit = light ? 14 : 78
    this.spare = light ? 4 : SPARE
    this.sharp = light ? 0 : 1250
    this.medium = light ? 1600 : 2700
    this.reach = light ? 1600 : 5200
    scene.primitives.add({ update: (frameState) => this.#draw(frameState), isDestroyed: () => false, destroy() {} })
  }

  get loading() {
    return this.#loading + this.#built.length + (this.#raising ? 1 : 0)
  }

  /** Cesium remet à jour chaque modèle à chaque image, même hors champ : on ne lui confie que les quartiers en vue. */
  #draw(frameState) {
    for (const layer of this.#layers) {
      layer.seen = !layer.sphere || frameState.cullingVolume.computeVisibility(layer.sphere) !== Intersect.OUTSIDE
      if (layer.seen) layer.model.update(frameState)
    }
  }

  #focus() {
    const { camera, canvas } = this.scene
    const c = camera.positionCartographic
    const here = [CMath.toDegrees(c.longitude), CMath.toDegrees(c.latitude)]
    const ray = camera.getPickRay(new Cartesian2(canvas.clientWidth / 2, canvas.clientHeight * 0.62))
    const hit = ray && this.surface.pick(ray)
    const far = Math.max(1200, this.surface.clearance() * 2.2)
    let target = hit
    if (!hit || Cartesian3.distance(hit, camera.positionWC) > far) {
      target = Cartesian3.add(
        camera.positionWC, Cartesian3.multiplyByScalar(camera.directionWC, far, new Cartesian3()), new Cartesian3())
    }
    const g = Cartographic.fromCartesian(target)
    return g ? [CMath.toDegrees(g.longitude), CMath.toDegrees(g.latitude)] : here
  }

  #plan() {
    const wanted = new Map()
    // En voyage, le sol passe d'abord ; la version fine des quartiers attend qu'il soit net.
    if (this.goal) this.#sharpNow = false
    else if (this.surface.settled) this.#sharpNow = true
    const clearance = this.goal ? 900 : this.surface.clearance()
    if (!this.enabled || this.covered || clearance > CEILING) return wanted
    const [lon, lat] = this.goal ?? this.#focus()
    if (Math.abs(lat) > 80) return wanted
    const fx = lonToX(lon, Z)
    const fy = latToY(lat, Z)
    const size = (40075016 * Math.cos(lat * CMath.RADIANS_PER_DEGREE)) / 2 ** Z
    this.#centre = { fx, fy, size }
    const reach = Math.min(this.reach, 2600 + clearance * 3)
    const r = Math.ceil(reach / size)
    const list = []
    for (let y = Math.floor(fy) - r; y <= fy + r; y++) {
      for (let x = Math.floor(fx) - r; x <= fx + r; x++) {
        const d = Math.hypot(x + 0.5 - fx, y + 0.5 - fy) * size
        if (d < reach) list.push([d, x, y])
      }
    }
    list.sort((a, b) => a[0] - b[0])
    for (const [d, x, y] of list.slice(0, this.limit)) {
      const detail = this.#sharpNow && d < this.sharp && clearance < 4500 ? 3 : d < this.medium ? 2 : 1
      wanted.set(`${x}/${y}`, { x, y, d, detail })
    }
    return wanted
  }

  /** Retire un quartier. Le modèle quitte l'écran tout de suite ; sa mémoire est rendue plus tard, un modèle par image. */
  #drop(key, chunk) {
    for (const layer of [chunk.layer, chunk.old]) this.#discard(layer)
    this.#chunks.delete(key)
  }

  #discard(layer) {
    if (layer && this.#layers.delete(layer)) this.#trash.push(layer.model)
  }

  async #build(key, want) {
    const chunk = this.#chunks.get(key) ?? { x: want.x, y: want.y, detail: 0, rise: 1, buildings: 0 }
    chunk.busy = true
    this.#chunks.set(key, chunk)
    this.#loading++
    try {
      const lon = xToLon(want.x + 0.5, Z)
      const lat = yToLat(want.y + 0.5, Z)
      const built = await cityPool.run('chunk', {
        x: want.x, y: want.y, detail: want.detail, french: inFrance(lon, lat), trees: [0, 0, 1300, 2600][want.detail],
      })
      if (built) this.#built.push({ key, chunk, built, detail: want.detail })
      else {
        chunk.detail = want.detail
        chunk.busy = false
      }
    } catch (error) {
      this.#fail(key, chunk, error)
    } finally {
      this.#loading--
    }
  }

  #fail(key, chunk, error) {
    chunk.busy = false
    chunk.retryAt = performance.now() + 8000
    console.warn(`Quartier ${key} indisponible :`, error.message)
  }

  /** Envoie un quartier à la carte graphique, puis l'affiche. Un seul à la fois. */
  async #raise({ key, chunk, built, detail }) {
    const gone = () => this.#chunks.get(key) !== chunk
    if (gone()) return
    this.#raising = true
    let layer
    try {
      const origin = Cartesian3.fromDegrees(built.lon, built.lat, built.height)
      layer = await solid(built.glb, Transforms.eastNorthUpToFixedFrame(origin), 1)
      // Tous les quartiers partagent le même soleil : inutile de le recopier dans chacun à chaque image.
      layer.shader.uniforms.u_sun.value = this.#sun
      this.#layers.add(layer)
      await new Promise((resolve, reject) => {
        layer.model.readyEvent.addEventListener(resolve)
        layer.model.errorEvent.addEventListener(reject)
      })
      if (gone()) throw new Error('retiré entre-temps')
      layer.sphere = BoundingSphere.clone(layer.model.boundingSphere)
      if (chunk.layer) {
        this.#discard(chunk.old)
        chunk.old = chunk.layer
        chunk.fade = 0
      } else this.#rise(chunk)
      Object.assign(chunk, { layer, detail, roofs: built.roofs, buildings: built.buildings, busy: false, retryAt: 0 })
      this.#dress(chunk)
    } catch (error) {
      this.#discard(layer)
      if (!gone()) this.#fail(key, chunk, error)
    } finally {
      this.#raising = false
    }
  }

  /** La vague part du point regardé et atteint d'abord le bord le plus proche du quartier. */
  #rise(chunk) {
    const span = tileSpan(chunk.x, chunk.y, this.#centre.fx, this.#centre.fy, this.#centre.size)
    chunk.wave = new Cartesian4(span.x, span.y, span.near, WAVE.width)
    chunk.end = span.far + WAVE.width
  }

  #animate(chunk, dt) {
    if (chunk.wave.z < chunk.end) {
      chunk.wave.z += dt * WAVE.speed
      if (chunk.wave.z >= chunk.end) chunk.wave.z = 1e7
    } else if (chunk.old) chunk.fade = Math.min(1, chunk.fade + dt / FADE)
    else if (chunk.rise === (chunk.leaving ? 0 : 1)) return
    chunk.rise = Math.min(1, Math.max(0, chunk.rise + (chunk.leaving ? -1 : 1) * dt / SINK))
    this.#dress(chunk)
    if (chunk.old && chunk.fade === 1) {
      this.#discard(chunk.old)
      chunk.old = null
    }
  }

  #dress({ layer, old, wave, rise, fade }) {
    for (const part of old ? [layer, old] : [layer]) {
      const { uniforms } = part.shader
      uniforms.u_wave.value = wave
      uniforms.u_grow.value = smoothstep(0, 1, rise)
      uniforms.u_fade.value = !old ? 1 : part === layer ? Math.max(0.001, fade) : -fade
    }
  }

  /** Hauteur bâtie au-dessus du sol à cet endroit, en mètres (0 hors des quartiers chargés). */
  roofAt(lon, lat) {
    const x = lonToX(lon, Z)
    const y = latToY(lat, Z)
    const roofs = this.#chunks.get(`${Math.floor(x)}/${Math.floor(y)}`)?.roofs
    if (!roofs) return 0
    return roofs[Math.floor((y % 1) * 128) * 128 + Math.floor((x % 1) * 128)]
  }

  update(dt) {
    const { scene } = this
    const { camera } = scene
    // Un envoi de géométrie et un de texture par image au plus, sauf pour les tuiles de Google, bien plus nombreuses.
    if (scene.jobScheduler) scene.jobScheduler._totalBudget = this.surface.tileset?.show ? 50 : 0.1
    if (this.#layers.size) {
      localSun(Transforms.eastNorthUpToFixedFrame(camera.positionWC), scene.context.uniformState.sunDirectionWC, this.#sun)
    }
    this.count = 0
    for (const [key, chunk] of this.#chunks) {
      if (!chunk.layer) continue
      this.count += chunk.buildings
      this.#animate(chunk, dt)
      if (chunk.leaving && (chunk.rise === 0 || !chunk.layer.seen)) this.#drop(key, chunk)
    }
    this.#trash.shift()?.destroy()

    const calm = !this.goal || camera.positionCartographic.height < DESCENT
    if (this.#built.length && !this.#raising && calm) {
      // Le plus proche d'abord ; ce qu'on ne demande plus et qui ne s'est jamais vu est oublié.
      const distance = ({ key }) => this.#wanted.get(key)?.d ?? Infinity
      const next = this.#built.reduce((a, b) => (distance(b) < distance(a) ? b : a))
      this.#built.splice(this.#built.indexOf(next), 1)
      if (distance(next) === Infinity) {
        next.chunk.busy = false
        if (!next.chunk.layer && this.#chunks.get(next.key) === next.chunk) this.#chunks.delete(next.key)
      } else this.#raise(next)
    }

    this.#since += dt
    if (this.#since < 0.25) return
    this.#since = 0
    this.#wanted = this.#plan()
    this.#retire()
    if (this.#built.length > 11) return
    const now = performance.now()
    const todo = []
    for (const [key, want] of this.#wanted) {
      const chunk = this.#chunks.get(key)
      if (chunk?.busy || chunk?.detail >= want.detail || (chunk?.retryAt ?? 0) > now) continue
      todo.push({ ...want, key, has: Boolean(chunk?.layer) })
    }
    for (const want of byUrgency(todo, this.medium)) {
      if (this.#loading >= (this.goal ? 3 : 5)) break
      this.#build(want.key, want)
    }
  }

  #retire() {
    const c = this.scene.camera.positionCartographic
    const lat = CMath.toDegrees(c.latitude)
    const [cx, cy] = [lonToX(CMath.toDegrees(c.longitude), Z), latToY(lat, Z)]
    const size = (40075016 * Math.cos(c.latitude)) / 2 ** Z
    const on = this.enabled && !this.covered
    const extra = []
    for (const [key, chunk] of this.#chunks) {
      chunk.leaving = false
      if (this.#wanted.has(key) || (chunk.busy && !chunk.layer)) continue
      extra.push([on ? Math.hypot((chunk.x + 0.5 - cx) * size, (chunk.y + 0.5 - cy) * size, c.height) : Infinity, key])
    }
    for (const key of toRetire(extra, this.#chunks.size, this.limit + this.spare, FORGET)) {
      const chunk = this.#chunks.get(key)
      chunk.leaving = true
      if (!chunk.layer) this.#drop(key, chunk)
    }
  }
}
