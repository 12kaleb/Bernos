import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = process.cwd();
const OUT_DIR = path.join(ROOT_DIR, 'frontend', 'public', 'images', 'opt');
const MANIFEST_PATH = path.join(ROOT_DIR, 'frontend', 'src', 'data', 'imageManifest.json');

const SOURCES = [
  { key: '/images/hero.png', file: 'frontend/public/images/hero.png', slug: 'hero' },
  { key: '/images/product-hoodie.png', file: 'frontend/public/images/product-hoodie.png', slug: 'product-hoodie' },
  { key: '/images/product-tee.png', file: 'frontend/public/images/product-tee.png', slug: 'product-tee' },
  { key: '/images/product-cargo.png', file: 'frontend/public/images/product-cargo.png', slug: 'product-cargo' },
  {
    key: '/src/assets/images/lookbook_one_1795857741108.jpg',
    file: 'frontend/src/assets/images/lookbook_one_1795857741108.jpg',
    slug: 'lookbook-one',
  },
  {
    key: '/src/assets/images/lookbook_two_1795857740946.jpg',
    file: 'frontend/src/assets/images/lookbook_two_1795857740946.jpg',
    slug: 'lookbook-two',
  },
  {
    key: '/src/assets/images/model_men_concrete_1795860580222.jpg',
    file: 'frontend/src/assets/images/model_men_concrete_1795860580222.jpg',
    slug: 'model-men-concrete',
  },
  {
    key: '/src/assets/images/model_men_night_transit_1795860579093.jpg',
    file: 'frontend/src/assets/images/model_men_night_transit_1795860579093.jpg',
    slug: 'model-men-night-transit',
  },
  {
    key: '/src/assets/images/model_men_studio_duo_1795860578016.jpg',
    file: 'frontend/src/assets/images/model_men_studio_duo_1795860578016.jpg',
    slug: 'model-men-studio-duo',
  },
  {
    key: '/src/assets/images/model_women_concrete_1795860578773.jpg',
    file: 'frontend/src/assets/images/model_women_concrete_1795860578773.jpg',
    slug: 'model-women-concrete',
  },
  {
    key: '/src/assets/images/model_women_night_transit_1795860580644.jpg',
    file: 'frontend/src/assets/images/model_women_night_transit_1795860580644.jpg',
    slug: 'model-women-night-transit',
  },
  {
    key: '/src/assets/images/model_women_studio_duo_1795860579281.jpg',
    file: 'frontend/src/assets/images/model_women_studio_duo_1795860579281.jpg',
    slug: 'model-women-studio-duo',
  },
  {
    key: '/src/assets/images/product_zip_hoodie_1795791185661.jpg',
    file: 'frontend/src/assets/images/product_zip_hoodie_1795791185661.jpg',
    slug: 'product-zip-hoodie',
  },
  {
    key: '/src/assets/images/product_longsleeve_tee_1795791186037.jpg',
    file: 'frontend/src/assets/images/product_longsleeve_tee_1795791186037.jpg',
    slug: 'product-longsleeve-tee',
  },
  {
    key: '/src/assets/images/product_field_overshirt_1795791185857.jpg',
    file: 'frontend/src/assets/images/product_field_overshirt_1795791185857.jpg',
    slug: 'product-field-overshirt',
  },
  {
    key: '/src/assets/images/product_wide_sweatpant_1795791188588.jpg',
    file: 'frontend/src/assets/images/product_wide_sweatpant_1795791188588.jpg',
    slug: 'product-wide-sweatpant',
  },
];

fs.mkdirSync(OUT_DIR, { recursive: true });

function probeDimensions(filePath) {
  const raw = execFileSync(
    'ffprobe',
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', filePath],
    { encoding: 'utf8' }
  );
  const parsed = JSON.parse(raw);
  const stream = parsed.streams?.[0] ?? {};
  return {
    width: Number(stream.width) || 960,
    height: Number(stream.height) || 1200,
  };
}

function encodeWebp(inputPath, outputPath, targetWidth) {
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-v',
      'error',
      '-i',
      inputPath,
      '-vf',
      `scale=${targetWidth}:-1:flags=lanczos`,
      '-c:v',
      'libwebp',
      '-quality',
      '82',
      '-compression_level',
      '6',
      outputPath,
    ],
    { stdio: 'inherit' }
  );
}

const manifest = {};

for (const item of SOURCES) {
  const absInput = path.join(ROOT_DIR, item.file);
  if (!fs.existsSync(absInput)) {
    throw new Error(`Missing source asset: ${item.file}`);
  }
  const out480 = path.join(OUT_DIR, `${item.slug}-480w.webp`);
  const out960 = path.join(OUT_DIR, `${item.slug}-960w.webp`);

  encodeWebp(absInput, out480, 480);
  encodeWebp(absInput, out960, 960);

  const dims = probeDimensions(out960);
  manifest[item.key] = {
    w480: `/images/opt/${item.slug}-480w.webp`,
    w960: `/images/opt/${item.slug}-960w.webp`,
    width: dims.width,
    height: dims.height,
  };
}

fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
console.log(`Generated ${Object.keys(manifest).length * 2} WebP variants and ${MANIFEST_PATH}`);
