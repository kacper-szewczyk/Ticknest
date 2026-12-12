import Box from '@mui/material/Box'
import { useId, type ReactElement } from 'react'
import type { AppLanguage } from './i18n/languages'

// Small inline SVG flags, so they look the same on every OS (Windows does not draw flag emoji) and add no
// dependency to the sign-in bundle. A flag stands for a country, not a language: show it next to the language name.

function UnitedKingdomFlag() {
  const clip = useId()
  return (
    <svg viewBox="0 0 60 30" preserveAspectRatio="xMidYMid slice">
      <clipPath id={clip}>
        <path d="M30 15h30v15zv15H0zH0V0zV0h30z" />
      </clipPath>
      <path d="M0 0h60v30H0z" fill="#012169" />
      <path d="M0 0l60 30m0-30L0 30" stroke="#fff" strokeWidth="6" />
      <path d="M0 0l60 30m0-30L0 30" clipPath={`url(#${clip})`} stroke="#C8102E" strokeWidth="4" />
      <path d="M30 0v30M0 15h60" stroke="#fff" strokeWidth="10" />
      <path d="M30 0v30M0 15h60" stroke="#C8102E" strokeWidth="6" />
    </svg>
  )
}

function SpainFlag() {
  return (
    <svg viewBox="0 0 3 2" preserveAspectRatio="xMidYMid slice">
      <path d="M0 0h3v2H0z" fill="#AA151B" />
      <path d="M0 .5h3v1H0z" fill="#F1BF00" />
    </svg>
  )
}

function PolandFlag() {
  return (
    <svg viewBox="0 0 8 5" preserveAspectRatio="xMidYMid slice">
      <path d="M0 0h8v5H0z" fill="#DC143C" />
      <path d="M0 0h8v2.5H0z" fill="#fff" />
    </svg>
  )
}

/** One flag per supported language; adding a language to `SUPPORTED_LANGUAGES` needs a flag here too. */
const FLAGS: Record<AppLanguage, () => ReactElement> = { en: UnitedKingdomFlag, es: SpainFlag, pl: PolandFlag }

/** The language's flag in colour, as a small rounded rectangle; decorative, so hidden from screen readers. */
export function LanguageFlag({ language }: { language: AppLanguage }) {
  const Flag = FLAGS[language]
  return (
    <Box
      component="span"
      aria-hidden="true"
      data-flag={language}
      sx={{
        position: 'relative',
        display: 'inline-flex',
        flexShrink: 0,
        width: 18,
        height: 13,
        borderRadius: '3px',
        overflow: 'hidden',
        '& svg': { display: 'block', width: '100%', height: '100%' },
        // A faint edge keeps the white of a flag visible on a light background.
        '&::after': {
          content: '""',
          position: 'absolute',
          inset: 0,
          borderRadius: 'inherit',
          boxShadow: 'inset 0 0 0 1px rgba(0, 0, 0, 0.18)',
          pointerEvents: 'none',
        },
      }}
    >
      <Flag />
    </Box>
  )
}
