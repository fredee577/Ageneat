import { useTranslation } from 'react-i18next'

const examples = [
  { id: 'A', key: 'development', icon: new URL('../../../../asset/folder-open.svg', import.meta.url).href, api: 'Claude API', skills: ['review', 'tests'], mcp: 'GitHub', preset: 'development' },
  { id: 'B', key: 'writing', icon: new URL('../../../../asset/square-pen.svg', import.meta.url).href, api: 'DeepSeek API', prompt: 'writing', skills: ['rewrite'], preset: 'writing' },
  { id: 'C', key: 'reading', icon: new URL('../../../../asset/notepad-text.svg', import.meta.url).href, api: 'Kimi API', prompt: 'reading', plugins: ['webClipper', 'citations'] },
] as const

export function GuideProjectExamples() {
  const { t } = useTranslation()
  return <div className="guide-project-examples">
    <div className="guide-project-examples__grid">
      {examples.map(example => <article className="guide-project-example" data-project={example.key} key={example.id} aria-label={t(`homePage.core.examples.${example.key}`)}>
        <span className="guide-project-example__id">{t('homePage.core.examples.project', { id: example.id })}</span>
        <h3><span className="guide-project-example__icon" aria-hidden="true" style={{ maskImage: `url("${example.icon}")`, WebkitMaskImage: `url("${example.icon}")` }} />{t(`homePage.core.examples.${example.key}`)}</h3>
        <div className="guide-project-example__item"><div className="guide-project-example__label">{t('homePage.core.examples.api')}</div><div className="guide-project-example__tags"><span>{example.api}</span></div></div>
        {'prompt' in example && <div className="guide-project-example__item"><div className="guide-project-example__label">{t('homePage.core.examples.prompt')}</div><div className="guide-project-example__tags"><span>{t(`homePage.core.examples.prompts.${example.prompt}`)}</span></div></div>}
        {'skills' in example && <div className="guide-project-example__item"><div className="guide-project-example__label">{t('homePage.core.examples.skills')}</div><div className="guide-project-example__tags">{example.skills.map(skill => <span key={skill}>{t(`homePage.core.examples.skillNames.${skill}`)}</span>)}</div></div>}
        {'mcp' in example && <div className="guide-project-example__item"><div className="guide-project-example__label">MCP</div><div className="guide-project-example__tags"><span>{example.mcp}</span></div></div>}
        {'plugins' in example && <div className="guide-project-example__item"><div className="guide-project-example__label">{t('homePage.core.examples.plugins')}</div><div className="guide-project-example__tags">{example.plugins.map(plugin => <span key={plugin}>{t(`homePage.core.examples.pluginNames.${plugin}`)}</span>)}</div></div>}
        {'preset' in example && <div className="guide-project-example__preset">{t('homePage.core.examples.preset', { name: t(`homePage.core.examples.presets.${example.preset}`) })}</div>}
      </article>)}
    </div>
    <p className="guide-muted">{t('homePage.core.examples.note')}</p>
  </div>
}
