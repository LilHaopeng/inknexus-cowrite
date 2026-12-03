/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/ui/index.html', './src/ui/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: {
          primary: 'var(--color-background-primary, #ffffff)',
          secondary: 'var(--color-background-secondary, #f7f7f9)',
          tertiary: 'var(--color-background-tertiary, #efeef3)',
          inverse: 'var(--color-background-inverse, #18181b)'
        },
        fg: {
          primary: 'var(--color-text-primary, #18181b)',
          secondary: 'var(--color-text-secondary, #52525b)',
          tertiary: 'var(--color-text-tertiary, #71717a)',
          inverse: 'var(--color-text-inverse, #ffffff)'
        },
        line: {
          primary: 'var(--color-border-primary, #e4e4e7)',
          secondary: 'var(--color-border-secondary, #d4d4d8)'
        },
        accent: {
          DEFAULT: '#6d5bd0',
          hover: '#5b49be',
          soft: 'rgba(109, 91, 208, 0.12)'
        }
      },
      fontFamily: {
        sans: ['var(--font-sans, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif)'],
        serif: ['"Noto Serif SC"', '"Source Han Serif SC"', '"Songti SC"', 'Georgia', 'serif']
      }
    }
  },
  plugins: []
}
