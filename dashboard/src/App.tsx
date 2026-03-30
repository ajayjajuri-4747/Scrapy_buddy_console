import { Routes, Route, Navigate } from 'react-router-dom';
import Layout from './components/Layout';
import AgentList from './pages/AgentList';
import AgentForm from './pages/AgentForm';
import ExecutionHistory from './pages/ExecutionHistory';

function App() {
  return (
    <Routes>
      <Route path="/" element={<Layout />}>
        <Route index element={<Navigate to="/page-agents" replace />} />
        <Route path="page-agents" element={<AgentList />} />
        <Route path="page-agents/new" element={<AgentForm />} />
        <Route path="page-agents/:id" element={<AgentForm />} />
        <Route path="request-agents" element={<AgentList />} />
        <Route path="request-agents/new" element={<AgentForm />} />
        <Route path="request-agents/:id" element={<AgentForm />} />
        <Route path="automation-agents" element={<AgentList />} />
        <Route path="automation-agents/new" element={<AgentForm />} />
        <Route path="automation-agents/:id" element={<AgentForm />} />
        <Route path="console-pilot" element={<AgentList />} />
        <Route path="console-pilot/new" element={<AgentForm />} />
        <Route path="console-pilot/:id" element={<AgentForm />} />
        <Route path="executions" element={<ExecutionHistory />} />
      </Route>
      {/* Legacy redirects for old dashboard links */}
      <Route path="/script/new" element={<Navigate to="/page-agents/new" replace />} />
      <Route path="/script/:id" element={<Navigate to="/page-agents/:id" replace />} />
      <Route path="/history" element={<Navigate to="/executions" replace />} />
    </Routes>
  );
}

export default App;
