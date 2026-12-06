// Librerías de terceros, descargadas bajo demanda y UNA sola vez, con versión fija e integridad (SRI).
import { CDN } from '../config.js';
import { loadScript, loadStyle, once } from './loader.js';

// El archivo es idéntico al de node_modules/@supabase/supabase-js 2.100.1.
const SUPABASE_SDK = {
  src: 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.100.1/dist/umd/supabase.js',
  integrity: 'sha384-A2l1C9W2fdLtUEVFG2cyIviz7hIX79WL+FcrxZDarEDZtRcfZqd9ipMQrM/5ksqT',
};
const LEAFLET_JS_SRI = 'sha384-cxOPjt7s7Iz04uaHJceBmS+qpjv2JkIHNVcuOrM+YHwZOmJGBXI00mdUXEq65HTH';
const LEAFLET_CSS_SRI = 'sha384-sHL9NAb7lN7rfvG5lfHpm643Xkcjzp4jFvuavGOndn6pjVqS6ny56CAt3nsEVT4H';
const HEIC_SRI = 'sha384-OTofQ0MEeiSgh62havBcemCIK0gqj809wX6UA0uPISNMRnR6NZyCdGzX3SbLrgwL';

export const supabaseSdk = once(() => loadScript(SUPABASE_SDK.src, { integrity: SUPABASE_SDK.integrity }));

export const leaflet = once(async () => {
  await loadStyle(CDN.leafletCss, { integrity: LEAFLET_CSS_SRI, crossOrigin: 'anonymous' });
  await loadScript(CDN.leafletJs, { integrity: LEAFLET_JS_SRI, crossOrigin: 'anonymous' });
});

/** HEIC → JPEG (iPhone). 1,3 MB: solo se pide cuando se abre el formulario de subida. */
export const heic2any = once(() => loadScript(CDN.heic2any, { integrity: HEIC_SRI, crossOrigin: 'anonymous' }).catch(() => {
  // Si no carga, la subida sigue funcionando con su mensaje de reserva.
}));
