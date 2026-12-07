/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // Tema principal: neutros cinza-azulados profundos (nunca preto/branco puros).
        ink: '#141a24',
        inkdeep: '#0b0f16',
        panel: '#1c2534',
        panel2: '#232f42',
        // Texto: off-white (nunca #eef1f6).
        paper: '#eef1f6',
        mist: '#b8c1d1',
        faint: '#93a1b5',
        // ÚNICA cor de destaque do app: roxo profundo.
        // Usada SOMENTE no botão principal de cada tela.
        brand: '#7c3aed',
        branddeep: '#6d28d9',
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
        'float-up': 'floatUp 2.6s ease-out forwards',
        'pop-in': 'popIn 0.25s ease-out',
        'pulse-ring': 'pulseRing 1.2s ease-out infinite',
        wiggle: 'wiggle 0.6s ease-in-out infinite',
      },
      keyframes: {
        floatUp: {
          '0%': { transform: 'translateY(0) scale(0.6)', opacity: '0' },
          '15%': { transform: 'translateY(-24px) scale(1.15)', opacity: '1' },
          '100%': { transform: 'translateY(-220px) scale(1)', opacity: '0' },
        },
        popIn: {
          '0%': { transform: 'scale(0.85)', opacity: '0' },
          '100%': { transform: 'scale(1)', opacity: '1' },
        },
        pulseRing: {
          '0%': { boxShadow: '0 0 0 0 rgba(238, 241, 246, 0.45)' },
          '100%': { boxShadow: '0 0 0 14px rgba(238, 241, 246, 0)' },
        },
        wiggle: {
          '0%, 100%': { transform: 'rotate(-6deg)' },
          '50%': { transform: 'rotate(6deg)' },
        },
      },
    },
  },
  plugins: [],
};
