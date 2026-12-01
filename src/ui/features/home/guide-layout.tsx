import { Fragment, type ReactNode } from 'react'
import { DottedDivider } from '../../components/dotted-divider'

const chapterIcon = new URL('../../../../asset/blackstar.svg', import.meta.url).href

export function GuideSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <section id={`guide-${id}`} className="home-guide__section"><h2><img src={chapterIcon} alt="" />{title}</h2><div className="home-guide__body">{children}</div></section>
}

export function GuideTable({ headers, rows, className }: { headers: ReactNode[]; rows: ReactNode[][]; className?: string }) {
  return <div className="guide-table"><table className={className}>
    <thead><tr>{headers.map((header, index) => <th scope="col" key={index}>{header}</th>)}</tr></thead>
    <tbody>{rows.map((row, index) => <Fragment key={index}>
      {index > 0 && <tr className="home-guide__table-divider" aria-hidden="true"><td colSpan={headers.length}><DottedDivider /></td></tr>}
      <tr>{row.map((cell, column) => column === 0 ? <th scope="row" key={column}>{cell}</th> : <td key={column}>{cell}</td>)}</tr>
    </Fragment>)}</tbody>
  </table></div>
}
