/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#0b0713',
        panel: '#17102a',
        panel2: '#1f1538',
        brand: '#a855f7',
        brand2: '#ec4899',
        gold: '#fbbf24',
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
          '0%': { boxShadow: '0 0 0 0 rgba(168, 85, 247, 0.55)' },
          '100%': { boxShadow: '0 0 0 14px rgba(168, 85, 247, 0)' },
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
