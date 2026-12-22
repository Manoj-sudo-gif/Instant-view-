import { useState, useRef, useEffect, ChangeEvent, DragEvent, FormEvent } from 'react';
import {
  UploadCloud,
  CheckCircle2,
  AlertCircle,
  RotateCw,
  Trash2,
  ArrowRight,
  TrendingUp,
  Lock,
  Eye,
  EyeOff,
  X,
} from 'lucide-react';
import { UploadedFileInfo, MappedSalesItem } from '../types/inventory';
import { parseSalesExcelFile } from '../utils/salesParser';
import { formatByteSize, requestHighCapacityStorage } from '../utils/storage';
import { ParseProgress } from '../utils/streamingCsvParser';

interface SalesDataUploadProps {
  onDataLoaded: (items: MappedSalesItem[], fileInfo: UploadedFileInfo) => void;
  fileInfo: UploadedFileInfo | null;
  onReset: () => void;
}

export function SalesDataUpload({
  onDataLoaded,
  fileInfo,
  onReset,
}: SalesDataUploadProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [parseProgress, setParseProgress] = useState<ParseProgress | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Server-verified upload session state (token held strictly in React memory)
  const [unlockToken, setUnlockToken] = useState<string | null>(null);
  const isUnlocked = unlockToken !== null;
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [modalMode, setModalMode] = useState<'verify' | 'setup'>('verify');
  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const [isSubmittingPassword, setIsSubmittingPassword] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [showPasswordText, setShowPasswordText] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const pendingFileRef = useRef<File | null>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const prevFileInfoRef = useRef<UploadedFileInfo | null>(fileInfo);

  // Re-lock Sales Report upload whenever Clear Session in the header clears sales data
  useEffect(() => {
    if (prevFileInfoRef.current && !fileInfo) {
      if (unlockToken) {
        void fetch('/api/sales-upload/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${unlockToken}` },
        }).catch(() => {});
      }
      setUnlockToken(null);
      pendingFileRef.current = null;
      setShowPasswordModal(false);
    }
    prevFileInfoRef.current = fileInfo;
  }, [fileInfo, unlockToken]);

  useEffect(() => {
    if (showPasswordModal) {
      const timer = setTimeout(() => {
        passwordInputRef.current?.focus();
      }, 30);
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && !isSubmittingPassword) {
          closePasswordModal();
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => {
        clearTimeout(timer);
        window.removeEventListener('keydown', handleKeyDown);
      };
    }
  }, [showPasswordModal, isSubmittingPassword]);

  const closePasswordModal = () => {
    setShowPasswordModal(false);
    setPasswordInput('');
    setConfirmPasswordInput('');
    setShowPasswordText(false);
    setPasswordError(null);
    pendingFileRef.current = null;
  };

  const openPasswordModal = async (droppedFile?: File) => {
    pendingFileRef.current = droppedFile || null;
    setPasswordInput('');
    setConfirmPasswordInput('');
    setShowPasswordText(false);
    setPasswordError(null);
    setShowPasswordModal(true);
    setIsCheckingStatus(true);

    try {
      const response = await fetch('/api/sales-upload/status', {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      const contentType = response.headers.get('content-type') || '';
      if (!response.ok || !contentType.includes('application/json')) {
        throw new Error('Could not reach password verification service.');
      }
      const data = await response.json();
      setModalMode(data.configured ? 'verify' : 'setup');
    } catch (err: unknown) {
      setModalMode('verify');
      setPasswordError(
        err instanceof Error ? err.message : 'Unable to connect to the server.'
      );
    } finally {
      setIsCheckingStatus(false);
      setTimeout(() => passwordInputRef.current?.focus(), 30);
    }
  };

  const requestUploadAccess = (droppedFile?: File) => {
    if (isProcessing) return;
    if (!isUnlocked) {
      void openPasswordModal(droppedFile);
      return;
    }
    if (droppedFile) {
      void processFile(droppedFile);
    } else {
      fileInputRef.current?.click();
    }
  };

  const handlePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isSubmittingPassword || isCheckingStatus) return;

    setPasswordError(null);

    if (modalMode === 'setup') {
      if (passwordInput.trim().length < 6) {
        setPasswordError('Password must be at least 6 characters.');
        return;
      }
      if (passwordInput !== confirmPasswordInput) {
        setPasswordError('Passwords do not match.');
        return;
      }
    }

    setIsSubmittingPassword(true);
    try {
      const endpoint =
        modalMode === 'setup'
          ? '/api/sales-upload/setup'
          : '/api/sales-upload/verify';
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ password: passwordInput }),
      });

      const contentType = response.headers.get('content-type') || '';
      const data = contentType.includes('application/json')
        ? await response.json().catch(() => ({}))
        : {};

      if (!response.ok) {
        if (data.needsSetup) {
          setModalMode('setup');
          setConfirmPasswordInput('');
        }
        setPasswordError(
          data.error ||
            `Password service error (HTTP ${response.status}). Please refresh and try again.`
        );
        passwordInputRef.current?.select();
        return;
      }

      if (typeof data.token !== 'string' || !data.token) {
        setPasswordError(
          'Unexpected response from server. Please refresh and try again.'
        );
        return;
      }

      const queuedFile = pendingFileRef.current;
      pendingFileRef.current = null;
      setUnlockToken(data.token);
      setShowPasswordModal(false);
      setPasswordInput('');
      setConfirmPasswordInput('');
      setShowPasswordText(false);
      setPasswordError(null);

      if (queuedFile) {
        void processFile(queuedFile);
      } else {
        fileInputRef.current?.click();
      }
    } catch {
      setPasswordError('Unable to reach server. Please try again.');
    } finally {
      setIsSubmittingPassword(false);
    }
  };

  const handleResetClick = () => {
    if (unlockToken) {
      void fetch('/api/sales-upload/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${unlockToken}` },
      }).catch(() => {});
    }
    setUnlockToken(null);
    pendingFileRef.current = null;
    onReset();
  };

  const processFile = async (file: File) => {
    setErrorMessage(null);
    setIsProcessing(true);
    setParseProgress({
      percent: 5,
      loadedBytes: 0,
      totalBytes: file.size,
      rowsParsed: 0,
      stage: 'Preparing 1 GB high-capacity cache...',
    });

    try {
      const lowerName = file.name.toLowerCase();
      if (
        !lowerName.endsWith('.xlsx') &&
        !lowerName.endsWith('.xls') &&
        !lowerName.endsWith('.csv')
      ) {
        throw new Error(
          'Unsupported file format. Please upload a Sales Excel (.xlsx, .xls) or .csv file exported from Wondersoft POS.'
        );
      }

      await requestHighCapacityStorage();
      const { items, fileInfo: info } = await parseSalesExcelFile(file, (progress) => {
        setParseProgress(progress);
      });

      if (items.length === 0) {
        throw new Error('No valid sales records found in the uploaded file.');
      }

      onDataLoaded(items, info);
    } catch (err: unknown) {
      console.error(err);
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to parse sales report file.'
      );
    } finally {
      setIsProcessing(false);
      setParseProgress(null);
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (!isUnlocked) {
        openPasswordModal(file);
      } else {
        processFile(file);
      }
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      requestUploadAccess(file);
    }
  };

  return (
    <div
      id="sales-data-upload-container"
      className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-4"
    >
      {/* Hidden file input kept mounted so Change File works too */}
      <input
        ref={fileInputRef}
        type="file"
        id="sales-file-input"
        accept=".xlsx,.xls,.csv"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Header section */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <TrendingUp className="w-5 h-5 text-indigo-600" />
            <h2 className="text-lg font-bold text-slate-800 tracking-tight">
              Upload Sales Report
            </h2>
            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
              Step 1
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Upload the sales report spreadsheet exported from Wondersoft POS software (.xlsx, .xls, .csv).
          </p>
        </div>
        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 bg-slate-50 border border-slate-200 px-2.5 py-1 rounded-lg self-start sm:self-auto">
          <Lock className={`w-3.5 h-3.5 ${isUnlocked ? 'text-emerald-600' : 'text-indigo-600'}`} />
          <span>{isUnlocked ? 'Upload Unlocked' : 'Password Protected'}</span>
        </div>
      </div>

      {/* When File is already parsed - Sleek Interface Emerald Banner */}
      {fileInfo ? (
        <div
          id="sales-file-uploaded-banner"
          className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 sm:p-5 text-emerald-950 flex flex-col md:flex-row md:items-center justify-between gap-4 transition-all"
        >
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-sm shadow-emerald-200">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-sm sm:text-base text-slate-900 truncate max-w-[280px] sm:max-w-md">
                  {fileInfo.fileName}
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-200/70 text-emerald-900">
                  Sales Report Loaded
                </span>
              </div>
              <div className="flex items-center gap-2 sm:gap-4 text-xs text-emerald-900/80 flex-wrap">
                <span>
                  <strong>{fileInfo.totalRows.toLocaleString()}</strong> Sales Records
                </span>
                {fileInfo.totalSalesUnits !== undefined && (
                  <>
                    <span>•</span>
                    <span>
                      <strong>{fileInfo.totalSalesUnits.toLocaleString()}</strong> Total Sold Units (from &quot;{fileInfo.detectedQuantityColumn || 'Quantity'}&quot;)
                    </span>
                  </>
                )}
                <span>•</span>
                <span>
                  <strong>{fileInfo.uniqueToonLabels.toLocaleString()}</strong> Unique Toon Labels
                </span>
                {fileInfo.uniqueEANs > 0 && (
                  <>
                    <span>•</span>
                    <span>
                      <strong>{fileInfo.uniqueEANs.toLocaleString()}</strong> Barcodes / EANs
                    </span>
                  </>
                )}
                <span>•</span>
                <span>Size: <strong>{formatByteSize(fileInfo.fileSize)}</strong></span>
                <span>•</span>
                <span className="text-slate-500 font-mono">
                  {fileInfo.uploadedAt}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-end md:self-center">
            <button
              type="button"
              id="change-sales-file-btn"
              onClick={() => requestUploadAccess()}
              className="text-xs px-3.5 py-1.5 rounded-lg border border-emerald-300 hover:bg-emerald-100/60 font-medium text-emerald-900 transition-colors cursor-pointer"
            >
              Change File
            </button>
            <button
              type="button"
              id="reset-sales-file-btn"
              onClick={handleResetClick}
              className="text-xs px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-white text-slate-600 hover:text-rose-600 transition-colors cursor-pointer flex items-center gap-1"
              title="Clear sales data"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          </div>
        </div>
      ) : (
        /* Drag & Drop Upload Zone */
        <div
          id="sales-dropzone-target"
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={() => requestUploadAccess()}
          className={`relative border-2 border-dashed rounded-xl p-8 sm:p-10 text-center transition-all cursor-pointer ${
            isDragging
              ? 'border-indigo-600 bg-indigo-50/40 scale-[0.99]'
              : 'border-slate-300 hover:border-indigo-500 bg-slate-50/50 hover:bg-slate-50'
          } ${isProcessing ? 'pointer-events-none opacity-60' : ''}`}
        >
          <div className="flex flex-col items-center justify-center space-y-3">
            <div
              className={`w-14 h-14 rounded-2xl flex items-center justify-center transition-transform ${
                isDragging
                  ? 'bg-indigo-600 text-white scale-110 shadow-md shadow-indigo-100'
                  : 'bg-indigo-50 border border-indigo-100 text-indigo-600'
              }`}
            >
              {isProcessing ? (
                <RotateCw className="w-6 h-6 animate-spin text-indigo-600" />
              ) : isUnlocked ? (
                <UploadCloud className="w-7 h-7" />
              ) : (
                <Lock className="w-7 h-7" />
              )}
            </div>

            <div className="space-y-1 w-full max-w-sm mx-auto">
              <p className="text-sm font-semibold text-slate-800">
                {isProcessing
                  ? parseProgress?.stage || 'Processing and validating sales records...'
                  : isUnlocked
                  ? 'Password verified — select your Sales Report file'
                  : 'Drop your Wondersoft Sales Report Excel file here'}
              </p>
              <p className="text-xs text-slate-500">
                {isProcessing && parseProgress
                  ? `${parseProgress.percent}% • ${parseProgress.rowsParsed.toLocaleString()} rows processed (${formatByteSize(parseProgress.totalBytes)})`
                  : isUnlocked
                  ? 'Unlocked! Click Browse File or drop your Excel/CSV file here.'
                  : 'Password required before uploading a Sales Report file.'}
              </p>
              {isProcessing && parseProgress && (
                <progress
                  value={Math.min(100, Math.max(4, parseProgress.percent))}
                  max={100}
                  className="w-full mt-2 h-2 rounded-full overflow-hidden block appearance-none [&::-webkit-progress-bar]:bg-slate-200 [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-value]:bg-indigo-600 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:transition-all [&::-moz-progress-bar]:bg-indigo-600"
                />
              )}
            </div>

            <button
              type="button"
              id="browse-sales-file-btn"
              disabled={isProcessing}
              onClick={(e) => {
                e.stopPropagation();
                requestUploadAccess();
              }}
              className={`mt-1 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-white text-xs font-semibold shadow-sm transition-all cursor-pointer ${
                isUnlocked
                  ? 'bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 shadow-emerald-100'
                  : 'bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 shadow-indigo-100'
              }`}
            >
              {!isUnlocked && <Lock className="w-3.5 h-3.5" />}
              <span>{isUnlocked ? 'Browse File' : 'Enter Password & Upload'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Error alert */}
      {errorMessage && (
        <div
          id="sales-upload-error-alert"
          className="flex items-start gap-2.5 p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium"
        >
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
          <div className="space-y-0.5">
            <span className="font-bold">Upload Failed</span>
            <p className="text-rose-700">{errorMessage}</p>
          </div>
        </div>
      )}

      {/* Password Gate Modal */}
      {showPasswordModal && (
        <div
          id="sales-password-modal-backdrop"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[3px] p-4"
          onClick={() => {
            if (!isSubmittingPassword) closePasswordModal();
          }}
        >
          <div
            id="sales-password-modal"
            className="relative w-full max-w-sm bg-white rounded-2xl border border-slate-200 shadow-2xl p-6 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={closePasswordModal}
              disabled={isSubmittingPassword}
              aria-label="Close password dialog"
              className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-3 pr-6">
              <div className="w-11 h-11 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-600 flex items-center justify-center shrink-0">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {modalMode === 'setup'
                    ? 'Set Sales Report Password'
                    : 'Sales Report Password'}
                </h3>
                <p className="text-xs text-slate-500">
                  {isCheckingStatus
                    ? 'Checking server status...'
                    : modalMode === 'setup'
                    ? 'First-time setup: create a password stored only on the server.'
                    : 'Verified on the server to unlock file upload.'}
                </p>
              </div>
            </div>

            {isCheckingStatus ? (
              <div className="py-6 flex items-center justify-center gap-2 text-xs font-medium text-slate-500">
                <RotateCw className="w-4 h-4 animate-spin text-indigo-600" />
                <span>Connecting to server...</span>
              </div>
            ) : (
              <form onSubmit={handlePasswordSubmit} className="space-y-4">
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="sales-upload-password-input"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      {modalMode === 'setup' ? 'New Password' : 'Password'}
                    </label>
                    <div className="relative">
                      <input
                        ref={passwordInputRef}
                        id="sales-upload-password-input"
                        type={showPasswordText ? 'text' : 'password'}
                        value={passwordInput}
                        disabled={isSubmittingPassword}
                        onChange={(e) => {
                          setPasswordInput(e.target.value);
                          if (passwordError) setPasswordError(null);
                        }}
                        placeholder={
                          modalMode === 'setup'
                            ? 'Enter new password (min 6 chars)'
                            : 'Enter password'
                        }
                        autoComplete="off"
                        className={`w-full rounded-lg border px-3.5 py-2.5 pr-10 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 transition-all disabled:bg-slate-50 ${
                          passwordError
                            ? 'border-rose-400 focus:ring-rose-500 bg-rose-50/40'
                            : 'border-slate-300 focus:ring-indigo-500 focus:border-indigo-500 bg-white'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPasswordText((prev) => !prev)}
                        aria-label={showPasswordText ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {showPasswordText ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {modalMode === 'setup' && (
                    <div className="space-y-1.5">
                      <label
                        htmlFor="sales-upload-confirm-password-input"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        Confirm Password
                      </label>
                      <input
                        id="sales-upload-confirm-password-input"
                        type={showPasswordText ? 'text' : 'password'}
                        value={confirmPasswordInput}
                        disabled={isSubmittingPassword}
                        onChange={(e) => {
                          setConfirmPasswordInput(e.target.value);
                          if (passwordError) setPasswordError(null);
                        }}
                        placeholder="Re-enter password"
                        autoComplete="off"
                        className={`w-full rounded-lg border px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 transition-all disabled:bg-slate-50 ${
                          passwordError
                            ? 'border-rose-400 focus:ring-rose-500 bg-rose-50/40'
                            : 'border-slate-300 focus:ring-indigo-500 focus:border-indigo-500 bg-white'
                        }`}
                      />
                    </div>
                  )}

                  {passwordError && (
                    <p
                      id="sales-password-error-msg"
                      className="flex items-center gap-1.5 text-xs font-medium text-rose-600 pt-0.5"
                    >
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{passwordError}</span>
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={closePasswordModal}
                    disabled={isSubmittingPassword}
                    className="px-3.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    id="sales-password-submit-btn"
                    disabled={
                      isSubmittingPassword ||
                      !passwordInput ||
                      (modalMode === 'setup' && !confirmPasswordInput)
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white text-xs font-semibold shadow-sm transition-colors cursor-pointer"
                  >
                    {isSubmittingPassword && (
                      <RotateCw className="w-3.5 h-3.5 animate-spin" />
                    )}
                    <span>
                      {modalMode === 'setup'
                        ? isSubmittingPassword
                          ? 'Saving...'
                          : 'Set Password & Unlock'
                        : isSubmittingPassword
                        ? 'Checking...'
                        : 'Unlock & Upload'}
                    </span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
