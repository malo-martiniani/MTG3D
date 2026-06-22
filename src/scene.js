/**
 * ============================================================
 *  scene.js — Module de la scène Three.js
 * 
 *  Référence les skills :
 *   - threejs-fundamentals : boilerplate Scène/Caméra/Renderer/Redimensionnement
 *   - threejs-textures     : chargement & configuration des textures (colorSpace, filtering)
 *   - threejs-materials    : ShaderMaterial, DoubleSide, uniforms
 *   - threejs-interaction  : suivi de la souris en coordonnées normalisées (NDC)
 *   - threejs-shaders      : ShaderMaterial custom, varyings, uniforms, GLSL
 *
 *  Architecture : la scène est initialisée UNE SEULE FOIS.
 *  À chaque recherche, seule la texture du mesh est mise à jour.
 * ============================================================
 */

import * as THREE from 'three';

/* ============================================================
 *  CONSTANTES & DIMENSIONS
 * ============================================================ */

/** Ratio standard d'une carte MTG : 2.5 x 3.5 pouces → ratio ≈ 0.714 */
const CARD_WIDTH = 2.5;
const CARD_HEIGHT = 3.5;

/** Intensité maximale de l'inclinaison en radians */
const MAX_TILT = 0.25;

/** Facteur de lissage pour le lerp (interpolation linéaire) */
const LERP_FACTOR = 0.065;

/* ============================================================
 *  SHADERS GLSL — Effet Holographique / Foil
 *
 *  Ref: threejs-shaders skill
 *    - ShaderMaterial avec uniforms (time, tilt, texture)
 *    - Varyings pour passer UV et position au fragment shader
 *    - Fonctions GLSL (mix, smoothstep, sin, cos, fract, dot)
 * ============================================================ */

/**
 * Vertex Shader
 * Transmet les UV et la position en espace monde au fragment shader.
 * Ref skill: built-in uniforms (modelViewMatrix, projectionMatrix)
 *            built-in attributes (position, uv, normal)
 */
const vertexShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPosition;
  varying vec3 vNormal;

  void main() {
    vUv = uv;
    // Position en espace monde pour les calculs de réflexion
    vWorldPosition = (modelMatrix * vec4(position, 1.0)).xyz;
    // Normale en espace vue pour l'éclairage
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * Fragment Shader — Effet Foil / Holographique
 * 
 * L'effet se compose de :
 *  1. La texture de la carte (image Scryfall)
 *  2. Un spectre arc-en-ciel/iridescent qui se déplace selon l'inclinaison (tilt)
 *  3. Un effet de brillance (fresnel) sur les bords
 *  4. Une animation temporelle subtile pour le scintillement
 *
 * Ref skill threejs-shaders: Fresnel effect, noise-based effects, texture sampling
 */
const fragmentShader = /* glsl */ `
  uniform sampler2D uTexture;
  uniform float uTime;
  uniform vec2 uTilt;        // Inclinaison X/Y normalisée (-1 à 1)
  uniform float uShowBack;   // 0.0 = face avant, 1.0 = face arrière
  uniform sampler2D uBackTexture;

  varying vec2 vUv;
  varying vec3 vWorldPosition;
  varying vec3 vNormal;

  /* --- Fonction utilitaire : conversion HSL → RGB --- */
  vec3 hsl2rgb(float h, float s, float l) {
    vec3 rgb = clamp(
      abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0,
      0.0, 1.0
    );
    return l + s * (rgb - 0.5) * (1.0 - abs(2.0 * l - 1.0));
  }

  /* --- Bruit simple pour la granularité du foil --- */
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    // --- Choix de la face (avant / arrière) ---
    vec2 uvCarte = vUv;
    
    // Si on affiche le dos, on inverse les UV horizontalement
    if (uShowBack > 0.5) {
      uvCarte.x = 1.0 - uvCarte.x;
    }

    vec4 couleurTexture = uShowBack > 0.5
      ? texture2D(uBackTexture, uvCarte)
      : texture2D(uTexture, uvCarte);

    // --- Calcul de l'effet holographique (uniquement face avant) ---
    if (uShowBack < 0.5) {
      // 1. Spectre arc-en-ciel basé sur le tilt et la position UV
      // Le décalage de teinte dépend de l'inclinaison de la carte
      float hueShift = dot(uTilt, vec2(0.5, 0.5));
      float hue = fract(
        vUv.x * 0.8 + vUv.y * 0.6
        + hueShift * 2.0
        + uTime * 0.05
      );

      // Couleur iridescente avec saturation contrôlée
      vec3 couleurArcEnCiel = hsl2rgb(hue, 0.75, 0.6);

      // 2. Masque de brillance — plus intense vers les bords et selon l'angle
      // Utilise un pattern diagonal qui se déplace avec le tilt
      float diagonale = vUv.x + vUv.y;
      float bande = sin(diagonale * 12.0 - uTilt.x * 8.0 - uTilt.y * 6.0 + uTime * 0.8);
      bande = smoothstep(0.2, 1.0, bande);

      // 3. Effet de brillance locale (simule des micro-particules métalliques)
      float grain = noise(vUv * 80.0 + uTime * 0.3);
      float etincelle = smoothstep(0.6, 0.95, grain);

      // 4. Intensité globale du foil basée sur l'angle d'inclinaison
      float angleTilt = length(uTilt);
      float intensiteFoil = smoothstep(0.0, 0.5, angleTilt) * 0.55;

      // 5. Fresnel simplifié — effet de brillance sur les bords
      vec3 viewDir = normalize(cameraPosition - vWorldPosition);
      float fresnel = pow(1.0 - max(0.0, dot(viewDir, vNormal)), 3.0);
      fresnel *= 0.3;

      // Combinaison : texture de base + overlay holographique
      vec3 foilOverlay = couleurArcEnCiel * (bande * 0.7 + etincelle * 0.3);
      couleurTexture.rgb = mix(
        couleurTexture.rgb,
        couleurTexture.rgb + foilOverlay,
        intensiteFoil + fresnel
      );

      // Léger boost de luminosité sur les reflets
      couleurTexture.rgb += vec3(fresnel * 0.15);
    }

    gl_FragColor = couleurTexture;
  }
`;

/* ============================================================
 *  VARIABLES DU MODULE
 * ============================================================ */

/** @type {THREE.Scene} */
let scene;
/** @type {THREE.PerspectiveCamera} */
let camera;
/** @type {THREE.WebGLRenderer} */
let renderer;
/** @type {THREE.Mesh} */
let carteMesh;
/** @type {THREE.ShaderMaterial} */
let carteMaterial;
/** @type {THREE.TextureLoader} */
let textureLoader;
/** @type {THREE.Texture|null} — Texture actuelle de la face avant */
let textureFaceAvant = null;
/** @type {THREE.Texture} — Texture du dos de la carte */
let textureDosCarte;
/** @type {THREE.Timer} */
let minuterie;

/** Position courante et cible de la souris en NDC (-1 à 1) */
const souris = { x: 0, y: 0 };
const sourisCible = { x: 0, y: 0 };

/** Inclinaison courante (lissée) et cible */
const inclinaisonCourante = { x: 0, y: 0 };

/* ============================================================
 *  INITIALISATION DE LA SCÈNE
 *
 *  Ref: threejs-fundamentals skill
 *   - PerspectiveCamera(fov, aspect, near, far)
 *   - WebGLRenderer({ antialias, alpha })
 *   - renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
 *   - AmbientLight + DirectionalLight
 *   - window resize handler
 *   - renderer.setAnimationLoop()
 * ============================================================ */

/**
 * Initialise la scène Three.js complète.
 * Appelée une seule fois au démarrage de l'application.
 * 
 * @param {HTMLElement} conteneur — L'élément DOM qui contiendra le canvas
 */
export function initialiserScene(conteneur) {
  // --- Scène ---
  scene = new THREE.Scene();
  // Pas de background, le CSS gère le fond sombre
  scene.background = null;

  // --- Caméra perspective (ref: threejs-fundamentals) ---
  camera = new THREE.PerspectiveCamera(
    45,                                         // FOV réduit pour un look plus "flat"
    window.innerWidth / window.innerHeight,     // Ratio d'aspect
    0.1,                                        // Plan de coupe proche
    100                                         // Plan de coupe éloigné
  );
  camera.position.set(0, 0, 6); // Recul pour voir la carte entière
  camera.lookAt(0, 0, 0);

  // --- Renderer WebGL (ref: threejs-fundamentals) ---
  renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,                      // Fond transparent (le CSS gère)
    powerPreference: 'high-performance'
  });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;
  conteneur.appendChild(renderer.domElement);

  // --- Éclairage (ref: threejs-fundamentals) ---
  // Lumière ambiante douce pour ne pas écraser les couleurs
  const lumiereAmbiante = new THREE.AmbientLight(0xffffff, 0.6);
  scene.add(lumiereAmbiante);

  // Lumière directionnelle principale (simule un éclairage de studio)
  const lumierePrincipale = new THREE.DirectionalLight(0xffffff, 0.8);
  lumierePrincipale.position.set(3, 4, 5);
  scene.add(lumierePrincipale);

  // Lumière d'appoint pour les reflets secondaires
  const lumiereAppoint = new THREE.DirectionalLight(0xd4c4ff, 0.3);
  lumiereAppoint.position.set(-3, 2, 3);
  scene.add(lumiereAppoint);

  // --- Chargement des textures (ref: threejs-textures) ---
  textureLoader = new THREE.TextureLoader();

  // Texture du dos de la carte
  textureDosCarte = textureLoader.load('/textures/card-back.png');
  textureDosCarte.colorSpace = THREE.SRGBColorSpace;
  textureDosCarte.minFilter = THREE.LinearMipmapLinearFilter;
  textureDosCarte.magFilter = THREE.LinearFilter;
  textureDosCarte.generateMipmaps = true;

  // --- Création du mesh de la carte ---
  creerCarteMesh();

  // --- Minuterie pour les animations (ref: threejs-fundamentals Timer r183) ---
  minuterie = new THREE.Timer();

  // --- Gestion du redimensionnement (ref: threejs-fundamentals) ---
  window.addEventListener('resize', gererRedimensionnement);

  // --- Suivi de la souris (ref: threejs-interaction) ---
  // Conversion de la position de la souris en coordonnées NDC
  window.addEventListener('mousemove', gererMouvementSouris);
  window.addEventListener('touchmove', gererTouchMove, { passive: true });

  // --- Lancement de la boucle de rendu (ref: threejs-fundamentals) ---
  renderer.setAnimationLoop(boucleAnimation);
}

/* ============================================================
 *  CRÉATION DU MESH DE LA CARTE
 *
 *  Ref: threejs-materials skill (ShaderMaterial)
 *  Ref: threejs-shaders skill (uniforms, varyings, DoubleSide)
 *  Ref: threejs-fundamentals skill (Mesh, PlaneGeometry)
 * ============================================================ */

/**
 * Crée le mesh plan qui représente la carte MTG.
 * Utilise un ShaderMaterial custom pour l'effet holographique.
 */
function creerCarteMesh() {
  // Géométrie plane aux dimensions standard MTG
  // PlaneGeometry(largeur, hauteur, segmentsW, segmentsH)
  const geometrie = new THREE.PlaneGeometry(CARD_WIDTH, CARD_HEIGHT, 1, 1);

  // Texture placeholder transparente (sera remplacée après recherche)
  const textureVide = new THREE.Texture();
  textureVide.needsUpdate = true;

  // ShaderMaterial avec notre shader holographique custom
  // Ref: threejs-shaders skill, threejs-materials skill
  carteMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uTexture:     { value: textureVide },        // Texture face avant
      uBackTexture: { value: textureDosCarte },     // Texture face arrière
      uTime:        { value: 0 },                   // Temps écoulé
      uTilt:        { value: new THREE.Vector2() },  // Inclinaison normalisée
      uShowBack:    { value: 0.0 },                  // Flag face arrière
    },
    vertexShader,
    fragmentShader,
    side: THREE.DoubleSide,    // Visible des deux côtés
    transparent: true,
  });

  carteMesh = new THREE.Mesh(geometrie, carteMaterial);
  scene.add(carteMesh);

  // Rendre la carte invisible tant qu'aucune image n'est chargée
  carteMesh.visible = false;
}

/* ============================================================
 *  MISE À JOUR DE LA TEXTURE
 *
 *  Ref: threejs-textures skill
 *   - TextureLoader.load() avec callbacks
 *   - colorSpace = SRGBColorSpace pour les textures couleur
 *   - minFilter, magFilter, anisotropy
 *   - dispose() de l'ancienne texture
 * ============================================================ */

/**
 * Charge une nouvelle image de carte et l'applique au mesh existant.
 * Ne recrée PAS la scène — met juste à jour la texture.
 *
 * @param {string} imageUrl — URL de l'image haute résolution (Scryfall)
 * @returns {Promise<void>}
 */
export function mettreAJourTexture(imageUrl) {
  return new Promise((resolve, reject) => {
    textureLoader.load(
      imageUrl,
      // Callback de succès
      (nouvelleTexture) => {
        // Configuration de la texture (ref: threejs-textures skill)
        nouvelleTexture.colorSpace = THREE.SRGBColorSpace;
        nouvelleTexture.minFilter = THREE.LinearMipmapLinearFilter;
        nouvelleTexture.magFilter = THREE.LinearFilter;
        nouvelleTexture.generateMipmaps = true;
        // Anisotropie maximale pour la netteté en angle
        nouvelleTexture.anisotropy = renderer.capabilities.getMaxAnisotropy();

        // Libération de l'ancienne texture (ref: threejs-textures dispose pattern)
        if (textureFaceAvant && textureFaceAvant.image) {
          textureFaceAvant.dispose();
        }

        // Mise à jour de l'uniform sans recréer le material
        textureFaceAvant = nouvelleTexture;
        carteMaterial.uniforms.uTexture.value = nouvelleTexture;

        // Rendre la carte visible et réinitialiser la rotation
        carteMesh.visible = true;
        carteMesh.rotation.set(0, 0, 0);

        resolve();
      },
      // Callback de progression (non utilisé)
      undefined,
      // Callback d'erreur
      (erreur) => {
        reject(new Error('Impossible de charger l\'image de la carte.'));
      }
    );
  });
}

/* ============================================================
 *  GESTION DES ÉVÉNEMENTS
 *
 *  Ref: threejs-interaction skill
 *   - Conversion souris → NDC : (clientX / width) * 2 - 1
 *   - Support tactile
 * ============================================================ */

/**
 * Met à jour la position cible de la souris en NDC.
 * @param {MouseEvent} evenement
 */
function gererMouvementSouris(evenement) {
  // Conversion en coordonnées normalisées (-1 à 1)
  // Ref: threejs-interaction — Mouse Position Conversion
  sourisCible.x = (evenement.clientX / window.innerWidth) * 2 - 1;
  sourisCible.y = -(evenement.clientY / window.innerHeight) * 2 + 1;
}

/**
 * Support tactile pour l'effet tilt.
 * @param {TouchEvent} evenement
 */
function gererTouchMove(evenement) {
  if (evenement.touches.length === 1) {
    const touch = evenement.touches[0];
    sourisCible.x = (touch.clientX / window.innerWidth) * 2 - 1;
    sourisCible.y = -(touch.clientY / window.innerHeight) * 2 + 1;
  }
}

/**
 * Ajuste la caméra et le renderer lors du redimensionnement.
 * Ref: threejs-fundamentals — Responsive Canvas pattern
 */
function gererRedimensionnement() {
  const largeur = window.innerWidth;
  const hauteur = window.innerHeight;

  camera.aspect = largeur / hauteur;
  camera.updateProjectionMatrix();

  renderer.setSize(largeur, hauteur);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
}

/* ============================================================
 *  BOUCLE D'ANIMATION
 *
 *  Ref: threejs-fundamentals — renderer.setAnimationLoop()
 *  Ref: threejs-interaction — smooth mouse tracking with lerp
 *  Ref: threejs-shaders — updating uniforms (time, tilt)
 * ============================================================ */

/**
 * Boucle de rendu principale.
 * Gère l'interpolation de l'inclinaison et la mise à jour des uniforms.
 */
function boucleAnimation() {
  minuterie.update();
  const tempsEcoule = minuterie.getElapsed();

  // --- Interpolation lissée de la position souris (Lerp) ---
  // Ref: threejs-interaction — smooth interpolation
  // Ref: threejs-fundamentals — MathUtils.lerp()
  souris.x = THREE.MathUtils.lerp(souris.x, sourisCible.x, LERP_FACTOR);
  souris.y = THREE.MathUtils.lerp(souris.y, sourisCible.y, LERP_FACTOR);

  if (carteMesh.visible) {
    // --- Inclinaison de la carte selon la souris ---
    // La rotation X dépend du mouvement vertical (souris.y)
    // La rotation Y dépend du mouvement horizontal (souris.x)
    const cibleRotX = souris.y * MAX_TILT;
    const cibleRotY = souris.x * MAX_TILT;

    inclinaisonCourante.x = THREE.MathUtils.lerp(inclinaisonCourante.x, cibleRotX, LERP_FACTOR);
    inclinaisonCourante.y = THREE.MathUtils.lerp(inclinaisonCourante.y, cibleRotY, LERP_FACTOR);

    carteMesh.rotation.x = inclinaisonCourante.x;
    carteMesh.rotation.y = inclinaisonCourante.y;

    // --- Détection de la face visible (avant / arrière) ---
    // Si la carte est retournée à plus de 90°, on affiche le dos
    // (Cela arrive si l'utilisateur manipule la rotation via d'autres moyens)
    const angleAbsoluY = Math.abs(carteMesh.rotation.y % (Math.PI * 2));
    const estFaceArriere = angleAbsoluY > Math.PI / 2 && angleAbsoluY < Math.PI * 1.5;
    carteMaterial.uniforms.uShowBack.value = estFaceArriere ? 1.0 : 0.0;

    // --- Mise à jour des uniforms du shader (ref: threejs-shaders) ---
    carteMaterial.uniforms.uTime.value = tempsEcoule;
    carteMaterial.uniforms.uTilt.value.set(souris.x, souris.y);
  }

  // Rendu final
  renderer.render(scene, camera);
}
