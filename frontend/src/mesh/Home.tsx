import { useState, useEffect, useRef } from 'react'
import { ArrowLeft, ArrowLeftRight, ArrowRight, CirclePlay, X } from 'lucide-react'
import WelcomeArt, { ArtPalette, Skyline } from './WelcomeArt'
import { convert, quote, type Corridor } from './corridors'
import { format, parse, rupees } from './amounts'
import './home.css'

function makeChoices(c: Corridor) {
  return [
    {
      href: '#send',
      title: 'Send money home',
      description: `I’m sending money from ${c.phase ? c.name : 'the UAE'} to my family in India.`,
      action: 'Estimate transfer',
      tip: `Enter an amount in ${c.currency} to see what your family would get in rupees.`,
    },
    {
      href: '#business',
      title: 'Get business funding',
      description: 'I run an Indian business and need funds before my export invoice is paid.',
      action: 'Estimate funding',
      tip: 'Check how much you could get after the fee on an export invoice.',
    },
    {
      href: '#demo',
      title: 'Show me the live demo',
      description: 'I want to see how local payments work and compare transfer fees.',
      action: 'Launch simulator',
      tip: 'Use the example or your own amounts, then run the simulation to see savings.',
    },
  ]
}
export default function Home({ page, corridor }: { page: string; corridor: Corridor }) {
  const choices = makeChoices(corridor)
  const [step, setStep] = useState(-1)
  const tourStart = useRef<HTMLButtonElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const [quotes, setQuotes] = useState(corridor.amounts)
  const selected = choices.findIndex((choice) => choice.href === page)
  useEffect(() => {
    setStep(-1)
  }, [page])
  useEffect(() => {
    if (step < 0) return
    next.current?.focus()
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) stopTour()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [step])
  function stopTour() {
    setStep(-1)
    tourStart.current?.focus()
  }
  if (selected >= 0) {
    const business = selected === 1,
      value = quotes[selected],
      amount = parse(value),
      base = business ? amount : convert(amount, corridor)
    const fee = Math.round((base * (business ? 150 : corridor.feeBps)) / 10000)
    const setValue = (s: string) => setQuotes(quotes.map((v, i) => (i === selected ? s : v)))
    return (
      <main className="wrap startScreen" key={selected}>
        <a href="#home" className="backLink">
          <ArrowLeft size={17} />
          All choices
        </a>
        <section className="card quoteCard">
          <WelcomeArt index={selected} />
          <ArtPalette />
          <h1>{choices[selected].title}</h1>
          <p>
            {business
              ? 'Estimate funding for a 30-day export invoice.'
              : 'Estimate a UPI payment to your family in India.'}
          </p>
          <label htmlFor="quote">{business ? 'Export invoice amount' : 'You send'}</label>
          <div className={'amount ' + (!base ? 'invalid' : '')}>
            <input
              id="quote"
              inputMode="decimal"
              aria-invalid={!base}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onFocus={(e) => e.target.select()}
              onBlur={() => {
                if (amount) setValue(format(amount / 100))
              }}
            />
            <span className={'flag ' + (business ? 'india' : corridor.flag)} />
            {business ? 'INR' : corridor.currency}
          </div>
          {!base && (
            <small role="alert">
              {amount && !base
                ? 'Enter at least 1 IDR to reach one paise.'
                : !value.trim()
                  ? 'Enter an amount to see your estimate.'
                  : Number(value.replaceAll(',', '')) > 999999999
                    ? 'Try a smaller amount (up to 999,999,999).'
                    : 'Use a positive amount with up to two decimal places.'}
            </small>
          )}
          {!business && (
            <div className="quoteLine">
              Simulated rate<b>{quote(corridor)}</b>
            </div>
          )}
          <div className="quoteLine">
            {business ? 'Funding fee (1.5%)' : 'Separate fee (0.40%)'}
            <b>{base ? rupees(fee) : '—'}</b>
          </div>
          <div className="quoteLine total" aria-live="polite">
            {business ? 'You could get' : 'Your family gets'}
            <b>{base ? rupees(business ? base - fee : base) : '—'}</b>
          </div>
          <p className="disclosure">
            {corridor.currency} · {corridor.rail} + UPI · Simulated estimate only. No money moves.
          </p>
          <a href="#home" className="primaryLink">
            Done <ArrowRight size={17} />
          </a>
          <a className="guestRoute" href="#login">Log in to use your wallet →</a>
        </section>
      </main>
    )
  }
  return (
    <main className="welcome">
      <ArtPalette />
      <div className="welcomeHero">
        <Skyline />
        <Skyline india />
        <div className="countryPair">
          <span className={'flag ' + corridor.flag} />
          {corridor.name} <ArrowLeftRight size={18} />
          <span className="flag india" />
          India
        </div>
        <h1>What would you like to do?</h1>
        <p>
          {corridor.phase
            ? `Simulated · ${corridor.phase} · ${corridor.rail} + UPI · ${corridor.credit}`
            : 'Aani + UPI · Choose a starting point to explore Paytm Liquidity Mesh.'}
        </p>
      </div>
      <div className="wrap options">
        {choices.map(({ href, title, description, action, tip }, i) => (
          <div className={'choiceSlot ' + (step === i ? 'current' : '')} key={href}>
            <a className={'choice card choice' + i} href={href}>
              <WelcomeArt index={i} />
              <h2>{title}</h2>
              <p>{description}</p>
              <span className="primaryLink">
                {action}
                <ArrowRight size={19} />
              </span>
            </a>
            {step === i && (
              <section className="tour" aria-label="Quick tour">
                <div className="tourTop">
                  <span>Quick tour · {step + 1} of 3</span>
                  <button aria-label="Close tour" onClick={stopTour}>
                    <X size={17} />
                  </button>
                </div>
                <strong>{title}</strong>
                <p aria-live="polite">{tip}</p>
                <div className="tourActions">
                  <button onClick={stopTour}>Skip tour</button>
                  <div className="flex gap-4">
                    {step > 0 && <button onClick={() => setStep(step - 1)}>Back</button>}
                    <button
                      ref={next}
                      className="next"
                      onClick={() => (step === 2 ? stopTour() : setStep(step + 1))}
                    >
                      {step === 2 ? 'Finish' : 'Next'}
                      <ArrowRight size={15} />
                    </button>
                  </div>
                </div>
              </section>
            )}
          </div>
        ))}
      </div>
      <button
        className="quickTour"
        ref={tourStart}
        onClick={() => (step < 0 ? setStep(0) : stopTour())}
      >
        <CirclePlay size={21} />
        {step < 0 ? 'Take a quick tour' : 'End tour'}
      </button>
    </main>
  )
}
