/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // Tema principal: neutros cinza-azulados profundos (nunca preto/branco puros).
        ink: '#0b0e14',
        inkdeep: '#070a10',
        panel: '#131924',
        panel2: '#1e273a',
        // Texto: off-white (nunca #eef1f6).
        paper: '#eef1f6',
        mist: '#b8c1d1',
        faint: '#93a1b5',
        // ÚNICA cor de destaque do app: roxo profundo.
        // Usada SOMENTE no botão principal de cada tela.
        brand: '#8b5cf6',
        branddeep: '#7c3aed',
        // Fallou 2026 (Gemini, aprovado por Gabriel em 2026-12-13):
        voicecyan: '#06b6d4',
        neonemerald: '#10b981',
        solargold: '#f59e0b',
        solargoldsoft: '#fbbf24',
        hotrose: '#ec4899',
        hotrosedeep: '#f43f5e',
        electricblue: '#2563eb',
        petcream: '#f5efe6',
        // Tema próprio da recarga: tons quentes/dourados escuros.
        goldbg: '#1e1710',
        goldpanel: '#2b2113',
        goldpanel2: '#352917',
        gold: '#e0a93e',
        goldsoft: '#f2d492',
        goldtext: '#f4e9d2',
        goldmist: '#c9b48a',
      },
      animation: {
        'pop-in': 'popIn 0.25s ease-out',
      },
      keyframes: {
        popIn: {
          '0%': { transform: 'scale(0.85)', opacity: '0' },
          '100%': { transform: 'scale(1)', opacity: '1' },
        },
      },
    },
  },
  plugins: [],
};
