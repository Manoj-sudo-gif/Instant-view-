import { Shirt, BarChart3, Search, Database, RotateCcw } from 'lucide-react';
import { UploadedFileInfo } from '../types/inventory';

interface HeaderProps {
  currentView: 'home' | 'instant' | 'report';
  onSelectView: (view: 'home' | 'instant' | 'report') => void;
  fileInfo: UploadedFileInfo | null;
  salesFileInfo?: UploadedFileInfo | null;
  onResetData?: () => void;
}

export function Header({
  currentView,
  onSelectView,
  fileInfo,
  salesFileInfo,
  onResetData,
}: HeaderProps) {
  return (
    <header
      id="app-header"
      className="sticky top-0 z-40 h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center"
    >
      <div className="w-full flex items-center justify-between md:grid md:grid-cols-[1fr_auto_1fr] gap-2 sm:gap-4">
        {/* Left: Primary View Switcher Navigation */}
        <nav id="primary-navigation" className="flex items-center gap-1 justify-self-start">
          <button
            type="button"
            id="nav-stock-report-btn"
            onClick={() => onSelectView('instant')}
            className={`px-2.5 sm:px-4 py-2 rounded-lg text-xs sm:text-sm transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              currentView === 'instant'
                ? 'bg-indigo-50 text-indigo-700 font-semibold border border-indigo-100'
                : 'text-slate-500 hover:bg-slate-50 font-medium'
            }`}
          >
            <span>Stock Report</span>
            {fileInfo && (
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
            )}
          </button>

          <button
            type="button"
            id="nav-sales-report-btn"
            onClick={() => onSelectView('report')}
            className={`px-2.5 sm:px-4 py-2 rounded-lg text-xs sm:text-sm transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              currentView === 'report'
                ? 'bg-indigo-50 text-indigo-700 font-semibold border border-indigo-100'
                : 'text-slate-500 hover:bg-slate-50 font-medium'
            }`}
          >
            <span>Sales Report</span>
            {salesFileInfo && (
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
            )}
          </button>
        </nav>

        {/* Center: Brand Logo & Title */}
        <div className="justify-self-center flex items-center">
          <button
            type="button"
            id="brand-logo-container"
            onClick={() => onSelectView('home')}
            className="flex items-center justify-center cursor-pointer text-center group whitespace-nowrap"
          >
            <span className="text-base sm:text-xl font-bold tracking-tight text-indigo-700 underline decoration-indigo-300 decoration-2 underline-offset-4 group-hover:text-indigo-800 transition-colors">
              INSTANT VIEW
            </span>
          </button>
        </div>

        {/* Right: File Status, Clear Session & Made By Two Fellows branding */}
        <div className="flex items-center justify-end gap-2 sm:gap-3 justify-self-end min-w-0">
          {(fileInfo || salesFileInfo) && (
            <div className="flex items-center gap-2 min-w-0">
              {currentView === 'report' && salesFileInfo ? (
                <div
                  id="sales-file-loaded-badge"
                  className="hidden xl:flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium min-w-0"
                >
                  <Database className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span className="max-w-[110px] truncate">{salesFileInfo.fileName}</span>
                  <span className="text-emerald-700 font-mono shrink-0">({salesFileInfo.totalRows})</span>
                </div>
              ) : fileInfo ? (
                <div
                  id="file-loaded-badge"
                  className="hidden xl:flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium min-w-0"
                >
                  <Database className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span className="max-w-[110px] truncate">{fileInfo.fileName}</span>
                  <span className="text-emerald-700 font-mono shrink-0">({fileInfo.totalRows})</span>
                </div>
              ) : null}

              {onResetData && (
                <button
                  type="button"
                  id="header-clear-session-btn"
                  onClick={onResetData}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold transition-all cursor-pointer shrink-0"
                  title="Clear Session and reset all loaded data"
                >
                  <RotateCcw className="w-3 h-3 text-rose-600" />
                  <span className="hidden lg:inline">Clear Session</span>
                </button>
              )}
            </div>
          )}

          <div
            id="header-made-by"
            className="hidden sm:flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-700 whitespace-nowrap shrink-0"
          >
            <span>Made By Two Fellows😎</span>
          </div>
        </div>
      </div>
    </header>
  );
}
