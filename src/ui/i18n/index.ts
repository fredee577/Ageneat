import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { enUs } from './en-us'

export const defaultLocale = 'en-US' as const

void i18n.use(initReactI18next).init({
  resources: {
    [defaultLocale]: {
      translation: enUs,
    },
  },
  lng: defaultLocale,
  fallbackLng: defaultLocale,
  interpolation: {
    escapeValue: false,
  },
  returnNull: false,
})

export default i18n
