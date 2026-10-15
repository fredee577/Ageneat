import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { enUs } from './en-us'
import { zhCn } from './zh-cn'
import { supportedLocales } from '../../domain/settings'

export const defaultLocale = 'en-US' as const

void i18n.use(initReactI18next).init({
  supportedLngs: [...supportedLocales],
  resources: {
    'zh-CN': { translation: zhCn },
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
