import { LoaderCircle } from 'lucide-react'

export default function LoadingScreen({ label = 'جاري تجهيز النظام...' }) {
  return (
    <div className="loading-screen">
      <div className="loading-card">
        <div className="loading-brand-pair">
          <img className="loading-brand-logo" src="/productivity-logo.png" alt="" width="36" height="36" />
          <img className="company-logo" src="/stc-logo-clean.png" alt="STC Specialized Trading & Construction" width="130" height="45" />
        </div>
        <LoaderCircle className="spin-icon" size={22} />
        <span>{label}</span>
      </div>
    </div>
  )
}
