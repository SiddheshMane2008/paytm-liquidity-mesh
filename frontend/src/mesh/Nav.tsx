import {
  PlayCircle,
  Calculator,
  House,
  Send,
  FileText,
  ArrowLeftRight,
  Wallet,
  ChartNoAxesCombined,
} from 'lucide-react'
const pages = [
  ['home', 'Home', House],
  ['send', 'Send money', Send],
  ['business', 'Fund invoice', FileText],
  ['demo', 'Simulator', ArrowLeftRight],
  ['wallet', 'Wallet', Wallet],
  ['dashboard', 'Dashboard', ChartNoAxesCombined],
  ['savings', 'Annual savings', Calculator],
  ['jury', '60s jury demo', PlayCircle],
] as const
export default function Nav({ page }: { page: string }) {
  return (
    <nav className="meshNav" aria-label="Main">
      {pages.map(([id, title, Icon]) => (
        <a
          key={id}
          className={id === 'home' ? 'homeLink' : undefined}
          aria-current={
            (page || '#home') === '#' + id || (id === 'wallet' && page === '#statement')
              ? 'page'
              : undefined
          }
          href={'#' + id}
        >
          <Icon size={17} />
          {title}
        </a>
      ))}
    </nav>
  )
}
