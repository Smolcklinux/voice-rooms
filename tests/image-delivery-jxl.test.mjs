import assert from 'node:assert/strict';
import { optimizedImageUrl } from '../src/lib/imageDelivery.ts';

const base = 'https://res.cloudinary.com/dz6aer3tp/image/upload';
// crua com versão e pasta
assert.equal(
  optimizedImageUrl(`${base}/v123/fallou/foto.jpg`),
  `${base}/q_auto,f_auto/v123/fallou/foto.jpg`,
);
// funde na transformação existente, preservando g_face
assert.equal(
  optimizedImageUrl(`${base}/w_200,h_200,c_fill,g_face/v1/fallou/a.jpg`),
  `${base}/w_200,h_200,c_fill,g_face,q_auto,f_auto/v1/fallou/a.jpg`,
);
// idempotente
const once = optimizedImageUrl(`${base}/w_800,c_limit/v1/fallou/a.jpg`);
assert.equal(optimizedImageUrl(once), once);
// já tem f_auto: só completa q_auto
assert.equal(
  optimizedImageUrl(`${base}/w_800,c_limit,f_auto/v1/fallou/a.jpg`),
  `${base}/w_800,c_limit,f_auto,q_auto/v1/fallou/a.jpg`,
);
// GIF, outro host, Google, vazio: intactos
assert.equal(optimizedImageUrl(`${base}/v1/fallou/anim.gif`), `${base}/v1/fallou/anim.gif`);
assert.equal(
  optimizedImageUrl('https://lh3.googleusercontent.com/a/foto=s512'),
  'https://lh3.googleusercontent.com/a/foto=s512',
);
assert.equal(optimizedImageUrl(undefined), undefined);
assert.equal(optimizedImageUrl('preset:aurora'), 'preset:aurora');
// vídeo não é imagem
assert.equal(
  optimizedImageUrl('https://res.cloudinary.com/dz6aer3tp/video/upload/v1/fallou/v.mp4'),
  'https://res.cloudinary.com/dz6aer3tp/video/upload/v1/fallou/v.mp4',
);
console.log('image-delivery-jxl: ok');
