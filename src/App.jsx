import { Suspense, lazy, useEffect } from 'react';
import { HashRouter, Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import { AppProvider, useApp } from './context/AppContext';
import NavBar from './components/NavBar';
import ConfirmDialog from './components/ConfirmDialog';
import UndoToast from './components/UndoToast';
import SyncIndicator from './components/SyncIndicator';
import CategoryTints from './components/CategoryTints';
import Home from './pages/Home';
import AddTransaction from './pages/AddTransaction';
import Transactions from './pages/Transactions';
import Categories from './pages/Categories';
import CategoryEdit from './pages/CategoryEdit';
import Tags from './pages/Tags';
import Wallets from './pages/Wallets';
import WalletEdit from './pages/WalletEdit';
import Transfer from './pages/Transfer';
import Debt from './pages/Debt';
import Interest from './pages/Interest';
import NewAdjustment from './pages/NewAdjustment';
import Settings from './pages/Settings';
import NavSettings from './pages/NavSettings';
import Templates from './pages/Templates';
import TemplateEdit from './pages/TemplateEdit';
import Budgets from './pages/Budgets';
import BudgetEdit from './pages/BudgetEdit';
import { LoadingScreen } from './pages/Gate';
import DataTooNewScreen from './components/DataTooNewScreen';

// Статистика тянет recharts — грузим её отдельным чанком по требованию.
const Stats = lazy(() => import('./pages/Stats'));

function BusyOverlay() {
  const { busy } = useApp();
  if (!busy) return null;
  return (
    <div className="busy-overlay">
      <div className="busy-overlay__box">
        <div className="spinner" />
        <span>Загрузка…</span>
      </div>
    </div>
  );
}

// После возврата из входа в Google (redirect приходит на корень) уводим в
// настройки, где откроется выбор таблицы для синхронизации.
function SyncSetupRedirect() {
  const { syncSetup } = useApp();
  const navigate = useNavigate();
  useEffect(() => {
    if (syncSetup) navigate('/settings');
  }, [syncSetup, navigate]);
  return null;
}

function Shell() {
  const { status, dataTooNew } = useApp();

  if (status === 'loading') return <LoadingScreen />;
  // Данные новее приложения — сначала обновление, данные не показываем.
  if (dataTooNew) return <DataTooNewScreen />;

  return (
    <div className="app">
      <CategoryTints />
      <main className="app__main">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/add/:type" element={<AddTransaction />} />
          <Route path="/edit/:id" element={<AddTransaction />} />
          <Route path="/transactions" element={<Transactions />} />
          <Route path="/categories" element={<Categories />} />
          <Route path="/categories/new" element={<CategoryEdit />} />
          <Route path="/categories/:id/edit" element={<CategoryEdit />} />
          <Route path="/wallets" element={<Wallets />} />
          <Route path="/wallets/new" element={<WalletEdit />} />
          <Route path="/wallets/:name/edit" element={<WalletEdit />} />
          <Route path="/transfer" element={<Transfer />} />
          <Route path="/transfer/:groupId" element={<Transfer />} />
          <Route path="/debt" element={<Debt />} />
          <Route path="/debt/:groupId" element={<Debt />} />
          <Route path="/interest" element={<Interest />} />
          <Route path="/adjust" element={<NewAdjustment />} />
          <Route path="/tags" element={<Tags />} />
          <Route path="/templates" element={<Templates />} />
          <Route path="/templates/new" element={<TemplateEdit />} />
          <Route path="/templates/:id/edit" element={<TemplateEdit />} />
          <Route path="/budgets" element={<Budgets />} />
          <Route path="/budgets/new" element={<BudgetEdit />} />
          <Route path="/budgets/:id/edit" element={<BudgetEdit />} />
          <Route
            path="/stats"
            element={
              <Suspense fallback={<div className="page"><div className="spinner" /></div>}>
                <Stats />
              </Suspense>
            }
          />
          <Route path="/settings" element={<Settings />} />
          <Route path="/settings/nav" element={<NavSettings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <NavBar />
      <UndoToast />
      <ConfirmDialog />
      <SyncIndicator />
      <BusyOverlay />
      <SyncSetupRedirect />
    </div>
  );
}

export default function App() {
  return (
    <HashRouter>
      <AppProvider>
        <Shell />
      </AppProvider>
    </HashRouter>
  );
}
