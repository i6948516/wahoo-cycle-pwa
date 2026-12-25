import { useEffect, useState } from 'react';
import type { AppSettings, AppTab, CsvSource } from './lib/types';
import { loadSettings, saveSettings } from './lib/settings';
import { preloadGis } from './lib/google/scripts';
import { AnalyzePage } from './pages/AnalyzePage';
import { SettingsPage } from './pages/SettingsPage';
import { FeedPage } from './pages/FeedPage';
import { AuthButton } from './components/AuthButton';
import { Icon, type IconName } from './components/Icons';

type NavItem = { id: AppTab; label: string; hint: string; icon: IconName };

const NAV_ITEMS: NavItem[] = [
  { id: 'analyze', label: 'Анализ', hint: 'CSV → метрики → AI', icon: 'activity' },
  { id: 'feed', label: 'Лента', hint: 'История тренировок', icon: 'list' },
  { id: 'settings', label: 'Настройки', hint: 'Google и LLM', icon: 'sliders' },
];

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [tab, setTab] = useState<AppTab>('analyze');
  const [source, setSource] = useState<CsvSource | null>(null);
  const [feedVersion, setFeedVersion] = useState(0);

  useEffect(() => {
    preloadGis();
  }, []);

  function handleSaveSettings(next: AppSettings): void {
    saveSettings(next);
    setSettings(next);
  }

  function handleWritten(): void {
    setFeedVersion((v) => v + 1);
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <Icon name="activity" size={23} />
          </span>
          <span className="brand-text">
            <strong>Cycle Wahoo FIT</strong>
            <span>Пульс, каденс, нагрузка</span>
          </span>
        </div>
        <div className="topbar-right">
          <span className="topbar-note">
            <Icon name="lock" size={14} />
            Без мощности · только ваши данные
          </span>
          <AuthButton />
        </div>
      </header>

      <div className="app-body">
        <aside className="sidebar">
          <nav className="side-nav" aria-label="Разделы">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`nav-button ${tab === item.id ? 'is-active' : ''}`}
                onClick={() => setTab(item.id)}
                aria-current={tab === item.id ? 'page' : undefined}
              >
                <span className="nav-icon">
                  <Icon name={item.icon} size={19} />
                </span>
                <span className="nav-text">
                  <strong>{item.label}</strong>
                  <small>{item.hint}</small>
                </span>
              </button>
            ))}
          </nav>

          <div className="sidebar-tip">
            <span className="eyebrow">
              <Icon name="sparkles" size={13} />
              Как это работает
            </span>
            <p>
              Секундный CSV разбирается прямо в браузере. В LLM уходит только сжатая сводка:
              итоговые метрики и окна по 30 секунд.
            </p>
            <p className="sidebar-tip-small">
              Ручка нагрузки, лаг пульса и короткие интервалы уже учтены в промпте.
            </p>
          </div>
        </aside>

        <main className="main">
          {tab === 'analyze' && (
            <AnalyzePage
              settings={settings}
              source={source}
              onSourceChange={setSource}
              onGoToSettings={() => setTab('settings')}
              onGoToFeed={() => setTab('feed')}
              onWritten={handleWritten}
            />
          )}
          {tab === 'feed' && (
            <FeedPage
              settings={settings}
              refreshToken={feedVersion}
              onGoToSettings={() => setTab('settings')}
            />
          )}
          {tab === 'settings' && (
            <SettingsPage settings={settings} onSave={handleSaveSettings} />
          )}
        </main>
      </div>

      <footer className="app-footer">
        <span>Cycle Wahoo FIT · PWA</span>
        <span>Не медицинская рекомендация · Данные тренировок остаются в Google Sheets</span>
      </footer>

      <nav className="mobile-nav" aria-label="Разделы">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`mobile-nav-button ${tab === item.id ? 'is-active' : ''}`}
            onClick={() => setTab(item.id)}
            aria-current={tab === item.id ? 'page' : undefined}
          >
            <Icon name={item.icon} size={21} />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
