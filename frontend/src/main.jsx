import React from 'react';
import { createRoot } from 'react-dom/client';
import Voter from './Voter.jsx';
import Admin from './Admin.jsx';
import Powered from './Powered.jsx';
import './app.css';
import './free.css';

class ErrorBoundary extends React.Component {
  state = { crashed: false };
  static getDerivedStateFromError() { return { crashed: true }; }
  render() {
    return this.state.crashed
      ? <div className="crash"><h2>Something went wrong</h2><p>Please reload the page.</p><button className="submit-btn" onClick={() => location.reload()}>Reload</button></div>
      : this.props.children;
  }
}

createRoot(document.getElementById('root')).render(
  <ErrorBoundary>
    <div className="voting-app">
      {location.pathname.startsWith('/admin') ? <Admin /> : <><Voter /><Powered /></>}
    </div>
  </ErrorBoundary>
);
