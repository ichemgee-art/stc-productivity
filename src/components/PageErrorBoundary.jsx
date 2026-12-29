import React from 'react'
import { RefreshCcw, TriangleAlert } from 'lucide-react'
import { captureClientError } from '../services/monitoringService'
import { isModuleLoadError, recoverRouteModule } from '../lib/routeLoading'

export default class PageErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
    this.retryWhenOnline = () => {
      if (this.state.error) recoverRouteModule(this.state.error)
    }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidMount() {
    window.addEventListener('online', this.retryWhenOnline)
  }

  componentWillUnmount() {
    window.removeEventListener('online', this.retryWhenOnline)
  }

  componentDidUpdate(prevProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null })
    }
  }

  componentDidCatch(error, info) {
    console.error('Page render error', error, info)
    recoverRouteModule(error)
    captureClientError(error, {
      source: 'react.error-boundary',
      componentStack: info?.componentStack || '',
      metadata: { resetKey: this.props.resetKey || '' },
    })
  }

  retry = () => {
    if (isModuleLoadError(this.state.error)) {
      // React.lazy caches a rejected import, so resetting state alone cannot
      // retry that module. Reload the same URL if an explicit retry is needed.
      window.location.reload()
    } else {
      this.setState({ error: null })
    }
  }

  render() {
    if (!this.state.error) return this.props.children

    const isDownloadError = isModuleLoadError(this.state.error)
    return (
      <section className="route-error-card" role="alert">
        <span className="route-error-card__icon"><TriangleAlert size={26} /></span>
        <div>
          <strong>{isDownloadError ? 'تعذر تحميل الصفحة مؤقتًا' : 'تعذر عرض الصفحة'}</strong>
          <p>{isDownloadError
            ? 'قد يكون السبب انقطاع الاتصال أو تحديث النظام. ستتم المحاولة تلقائيًا عند عودة الاتصال، ويمكنك إعادة المحاولة الآن.'
            : 'حدث خطأ أثناء عرض الصفحة. جرّب إعادة المحاولة. إذا استمر الخطأ، تواصل مع مسؤول النظام.'}</p>
        </div>
        <button className="btn btn-primary" type="button" onClick={this.retry}><RefreshCcw size={16} /> إعادة المحاولة</button>
      </section>
    )
  }
}
