'use client'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'

export default function Home() {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(true)

  // Phone-width screens land on the mobile surface; desktop on the full dashboard.
  // The two report pages bring you back to them after signing in.
  function dest() {
    const next = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('next')
    if (next === '/cash' || next === '/spend' || next === '/contacts-check' || next === '/company-contacts') return next
    return (typeof window !== 'undefined' && window.innerWidth < 768) ? '/m' : '/dashboard'
  }

  // If the server already accepts our session cookie, skip the form.
  // /?signin always shows the form.
  useEffect(function() {
    if (new URLSearchParams(window.location.search).has('signin')) { setChecking(false); return }
    let alive = true
    fetch('/api/auth/session', { cache: 'no-store' }).then(function(r){ return r.json() }).then(function(d){
      if (!alive) return
      if (d && d.ok) router.replace(dest())
      else setChecking(false)
    }).catch(function(){ if (alive) setChecking(false) })
    return function(){ alive = false }
  }, [router])

  function submit(e) {
    e.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.trim(), password: input }) })
      .then(function(r){
        if (r.ok) { router.replace(dest()); return }
        setBusy(false); setInput('')
        if (r.status === 401) setError('Incorrect email or password')
        else if (r.status === 429) setError('Too many attempts. Wait a few minutes and try again.')
        else setError('Sign-in is not working right now. Please try again.')
      })
      .catch(function(){ setBusy(false); setError('Could not reach PeerChair. Please try again.') })
  }

  const field = {
    width:'100%', padding:'12px 14px', borderRadius:6,
    background:'#080f1a', border: error ? '1px solid #e74c3c' : '1px solid rgba(255,255,255,0.1)',
    color:'#e8f2ff', fontSize:16, outline:'none', fontFamily:'inherit', boxSizing:'border-box',
    transition:'border-color 0.2s'
  }

  if (checking) return null

  return (
    <div style={{
      display:'flex', alignItems:'center', justifyContent:'center',
      minHeight:'100vh', background:'#080f1a',
      fontFamily:"'Palatino Linotype','Book Antiqua',Palatino,serif"
    }}>
      <div style={{
        background:'#0f1e2e', border:'1px solid rgba(240,200,74,0.2)',
        borderRadius:12, padding:'48px 40px', width:340,
        boxShadow:'0 20px 60px rgba(0,0,0,0.6)'
      }}>
        <div style={{textAlign:'center', marginBottom:32}}>
          <div style={{fontSize:13,fontWeight:700,color:'#f0c84a',letterSpacing:3,textTransform:'uppercase',marginBottom:6}}>PeerChair</div>
          <div style={{fontSize:11,color:'#3a5a74',letterSpacing:2,textTransform:'uppercase'}}>Chapter Director Platform</div>
        </div>
        <form onSubmit={submit}>
          <input type="email" name="email" autoComplete="username" autoCapitalize="none" required
            value={email} onChange={function(e){ setEmail(e.target.value) }} placeholder="Email" aria-label="Email" autoFocus
            style={{ ...field, marginBottom:12 }}/>
          <input type="password" name="password" autoComplete="current-password" required
            value={input} onChange={function(e){ setInput(e.target.value) }} placeholder="Password" aria-label="Password"
            style={field}/>
          {error && <div role="alert" style={{color:'#e74c3c',fontSize:12,marginTop:8,textAlign:'center'}}>{error}</div>}
          <button type="submit" disabled={busy} style={{
            width:'100%', marginTop:16, padding:'12px',
            background:'rgba(240,200,74,0.15)', border:'1px solid rgba(240,200,74,0.4)',
            color:'#f0c84a', borderRadius:6, cursor:'pointer',
            fontSize:13, fontWeight:600, letterSpacing:1, fontFamily:'inherit'
          }}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
      </div>
    </div>
  )
}
