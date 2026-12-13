import { Component, type ReactNode } from "react"

interface Props {
  children: ReactNode
  location: string
}

export class LoadBoundary extends Component<Props> {
  state = { failed: false, location: this.props.location }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  static getDerivedStateFromProps({ location }: Props, state: { location: string }) {
    return location === state.location ? null : { location, failed: false }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return <section role="alert" className="grid gap-3 p-6 text-sm">
      <h2 className="font-semibold">This page couldn’t load</h2>
      <p>Check your connection and reload the dashboard.</p>
      <div className="flex gap-4">
        <button type="button" className="underline" onClick={() => window.location.reload()}>Reload dashboard</button>
        <a className="underline" href="/">Return home</a>
      </div>
    </section>
  }
}
