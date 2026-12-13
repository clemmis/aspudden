import { Component, type ComponentChildren } from 'preact';

/** Last-resort guard: a render bug must not leave a blank frame on the wall. Reloads after 60 s. */
export class ErrorBoundary extends Component<{ children: ComponentChildren }, { err: boolean }> {
  state = { err: false };
  private timer: ReturnType<typeof setTimeout> | null = null;
  componentDidCatch() {
    this.setState({ err: true });
    this.timer = setTimeout(() => location.reload(), 60_000);
  }
  componentWillUnmount() { if (this.timer) clearTimeout(this.timer); }
  render() {
    if (this.state.err) {
      return <div style={{ color: '#C5BBA3', font: '20px DM Sans, sans-serif', padding: '48px' }}>Något gick fel. Laddar om om en minut …</div>;
    }
    return this.props.children;
  }
}
