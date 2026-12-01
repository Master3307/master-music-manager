import { Component } from 'react';
import { useLocation } from 'react-router';
import { ErrorPage } from './ErrorPage.jsx';

class Catch extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error, info) {
    console.error(error, info?.componentStack);
  }
  componentDidUpdate(prev) {
    // Another address: try drawing the page again.
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }
  render() {
    return this.state.error ? <ErrorPage code="crash" error={this.state.error} /> : this.props.children;
  }
}

/** If a page breaks while drawing, show the error page instead of a blank screen. Moving to another page tries again. */
export function ErrorBoundary({ children }) {
  const { key } = useLocation();
  return <Catch resetKey={key}>{children}</Catch>;
}
