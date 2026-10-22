import { Trans, useTranslation } from 'react-i18next'
import { DottedDivider } from '../../components/dotted-divider'

// Guide 正文的样式参考，直接使用正文元素与共享样式。 / Guide reference uses actual document elements and shared styles.
export function GuideStyleReference() {
  const { t } = useTranslation()
  return <section id="guide-styles" className="home-guide__section">
    <h2><img src={new URL('../../../../asset/blackstar.svg', import.meta.url).href} alt="" />{t('homePage.styleReference')}</h2>
    <div className="home-guide__body">
      <p className="home-guide__lead">{t('homePage.guideStyleReferenceReuseTheseLayoutsAndContent')}</p>

      <h3>{t('homePage.bodyAndInlineFormatting')}</h3>
      <p><Trans i18nKey="homePage.inlineFormatting" components={{ strong: <strong />, em: <em /> }} /></p>
      <p><Trans i18nKey="homePage.inlineCodeAndKeys" components={{ code: <code /> }} /></p>
      <p><Trans i18nKey="homePage.inlineLinkAndNumbers" components={{ a: <a href="#guide-style-notes" /> }} /></p>
      <p className="guide-muted">{t('homePage.supportingTextUseForLowerPriorityInformation')}</p>

      <h3>{t('homePage.listsAndSteps')}</h3>
      <h4>{t('homePage.unorderedList')}</h4>
      <ul><li>{t('homePage.expressOnePointPerListItem')}</li><li>{t('homePage.confirmWhatYouWantToKeep')}</li></ul>
      <h4>{t('homePage.orderedSteps')}</h4>
      <ol><li><strong>{t('homePage.chooseAProject')}</strong> {t('homePage.confirmTheTargetFolderAndAgent')}</li><li><strong>{t('homePage.reviewResources')}</strong> {t('homePage.confirmWhatYouWantToKeep')}</li><li><strong>{t('homePage.applyTheConfiguration')}</strong> {t('homePage.reviewOverviewWhenFinished')}</li></ol>
      <h3>{t('homePage.quotations')}</h3>
      <blockquote><p>{t('homePage.useQuotationsForExcerptsOrStandaloneStatementsRather')}</p><footer>— <cite>{t('homePage.exampleSource')}</cite></footer></blockquote>

      <h3>{t('homePage.codeAndFilePaths')}</h3>
      <figure className="guide-code"><figcaption>{t('homePage.jsonConfigurationExample')}</figcaption><pre tabIndex={0} aria-label={t('homePage.jsonExample')}><code>{'{\n  "name": "example-skill",\n  "enabled": true\n}'}</code></pre></figure>

      <h3>{t('homePage.tables')}</h3>
      <div className="guide-table-scroll" tabIndex={0} role="region" aria-label={t('homePage.sampleResourceTable')}>
        <table><caption>{t('homePage.tableCaptionExampleResourceInformation')}</caption><thead><tr><th scope="col">{t('homePage.resource')}</th><th scope="col">{t('homePage.purpose')}</th><th scope="col">{t('homePage.exampleFile')}</th></tr></thead><tbody>
          <tr><th scope="row">{t('homePage.skill')}</th><td>{t('homePage.reusableTaskGuidance')}</td><td><code>SKILL.md</code></td></tr>
          <tr className="home-guide__table-divider" aria-hidden="true"><td colSpan={3}><DottedDivider /></td></tr>
          <tr><th scope="row">{t('homePage.instruction')}</th><td>{t('homePage.sharedOrProjectSpecificInstructions')}</td><td><code>AGENTS.md</code></td></tr>
        </tbody></table>
      </div>

      <h3 id="guide-style-notes">{t('homePage.notesAndCallouts')}</h3>
      <aside className="guide-note"><strong>{t('homePage.note')}</strong><p>{t('homePage.explainTheScopeOrPrerequisitesOfTheSurrounding')}</p></aside>

    </div>
  </section>
}
