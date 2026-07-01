'use client';

import React, { useState, useEffect, useRef } from 'react';

interface TaskResult {
  row: number;
  company: string;
  url: string;
  phone: string;
  otherPhones: string;
  gtm: string;
  gads: string;
  signal: 'Balise détectée' | 'Organic';
  status: 'success' | 'error' | 'pending';
  errorMessage?: string;
}

interface Task {
  id: string;
  status: 'idle' | 'running' | 'paused' | 'completed' | 'failed';
  progress: number;
  total: number;
  processed: number;
  gtmCount: number;
  gadsCount: number;
  detectedCount: number;
  organicCount: number;
  errorsCount: number;
  results: TaskResult[];
  originalFileName: string;
  createdAt: number;
  updatedAt: number;
}

export default function Home() {
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [task, setTask] = useState<Task | null>(null);
  const [isPolling, setIsPolling] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  
  // Search and Filter State
  const [searchQuery, setSearchQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  
  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 50;

  const fileInputRef = useRef<HTMLInputElement>(null);
  const pollingRef = useRef<NodeJS.Timeout | null>(null);

  // Poll task status
  useEffect(() => {
    if (isPolling && taskId) {
      const fetchTaskStatus = async () => {
        try {
          const res = await fetch(`/api/task?id=${taskId}`);
          if (!res.ok) throw new Error('Échec de récupération du statut');
          const data: Task = await res.json();
          setTask(data);
          
          if (data.status === 'completed' || data.status === 'failed' || data.status === 'paused') {
            setIsPolling(false);
          }
        } catch (error) {
          console.error('Error polling task:', error);
          setIsPolling(false);
        }
      };

      // Poll immediately and then every 1500ms
      fetchTaskStatus();
      pollingRef.current = setInterval(fetchTaskStatus, 1500);
    } else {
      if (pollingRef.current) {
        clearInterval(pollingRef.current);
        pollingRef.current = null;
      }
    }

    return () => {
      if (pollingRef.current) {
        clearInterval(pollingRef.current);
      }
    };
  }, [isPolling, taskId]);

  // Handle Drag & Drop
  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);

    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      const droppedFile = e.dataTransfer.files[0];
      const name = droppedFile.name.toLowerCase();
      if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
        setFile(droppedFile);
      } else {
        alert('Veuillez sélectionner un fichier Excel (.xlsx ou .xls).');
      }
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setFile(e.target.files[0]);
    }
  };

  // Upload Excel file and start task
  const handleUpload = async () => {
    if (!file) return;

    setUploading(true);
    const formData = new FormData();
    formData.append('file', file);

    try {
      const res = await fetch('/api/upload', {
        method: 'POST',
        body: formData,
      });

      if (!res.ok) {
        const errData = await res.json();
        throw new Error(errData.error || 'Erreur lors de l\'upload');
      }

      const uploadResult = await res.json();
      setTaskId(uploadResult.taskId);
      
      // Fetch initial task state
      const taskRes = await fetch(`/api/task?id=${uploadResult.taskId}`);
      const initialTask: Task = await taskRes.json();
      setTask(initialTask);
      setCurrentPage(1);

      // Start processing automatically
      await fetch('/api/task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: uploadResult.taskId, action: 'start' }),
      });

      setIsPolling(true);
    } catch (err: any) {
      alert(err.message || 'Erreur de traitement du fichier Excel');
    } finally {
      setUploading(false);
    }
  };

  // Control Actions (Start/Pause)
  const handleStartTask = async () => {
    if (!taskId) return;
    try {
      await fetch('/api/task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: taskId, action: 'start' }),
      });
      setIsPolling(true);
      if (task) {
        setTask({ ...task, status: 'running' });
      }
    } catch (err) {
      console.error('Error starting task:', err);
    }
  };

  const handlePauseTask = async () => {
    if (!taskId) return;
    try {
      await fetch('/api/task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: taskId, action: 'pause' }),
      });
      setIsPolling(false);
      if (task) {
        setTask({ ...task, status: 'paused' });
      }
    } catch (err) {
      console.error('Error pausing task:', err);
    }
  };

  const handleDownload = () => {
    if (!taskId) return;
    window.open(`/api/download?id=${taskId}`, '_blank');
  };

  const handleReset = () => {
    if (pollingRef.current) {
      clearInterval(pollingRef.current);
    }
    setFile(null);
    setTaskId(null);
    setTask(null);
    setIsPolling(false);
    setSearchQuery('');
    setFilterStatus('all');
    setCurrentPage(1);
  };

  // Filter and Search Logic
  const filteredResults = task
    ? task.results.filter(r => {
        const matchesSearch = 
          r.company.toLowerCase().includes(searchQuery.toLowerCase()) ||
          r.url.toLowerCase().includes(searchQuery.toLowerCase()) ||
          r.phone.toLowerCase().includes(searchQuery.toLowerCase()) ||
          (r.otherPhones && r.otherPhones.toLowerCase().includes(searchQuery.toLowerCase()));

        if (filterStatus === 'all') return matchesSearch;
        if (filterStatus === 'detected') return matchesSearch && r.signal === 'Balise détectée';
        if (filterStatus === 'organic') return matchesSearch && r.signal === 'Organic';
        if (filterStatus === 'gtm') return matchesSearch && r.gtm !== 'Absent';
        if (filterStatus === 'gads') return matchesSearch && r.gads !== 'Absent';
        if (filterStatus === 'error') return matchesSearch && r.status === 'error';
        if (filterStatus === 'pending') return matchesSearch && r.status === 'pending';
        return matchesSearch;
      })
    : [];

  // Pagination Logic
  const totalPages = Math.ceil(filteredResults.length / itemsPerPage);
  const indexOfLastItem = currentPage * itemsPerPage;
  const indexOfFirstItem = indexOfLastItem - itemsPerPage;
  const currentItems = filteredResults.slice(indexOfFirstItem, indexOfLastItem);

  const handlePageChange = (pageNumber: number) => {
    if (pageNumber >= 1 && pageNumber <= totalPages) {
      setCurrentPage(pageNumber);
    }
  };

  // Format File Size
  const formatBytes = (bytes: number, decimals = 2) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
  };

  return (
    <div className="app-layout">
      {/* Sidebar (Left panel) */}
      <aside className="sidebar">
        <div className="sidebar-header">
          <span className="sidebar-logo">🏷️</span>
          <h1 className="sidebar-title">Tag Scanner</h1>
        </div>
        
        <div className="sidebar-divider" />
        
        {/* Section: Import */}
        <h2 style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-primary)' }}>📁 Import de données</h2>
        
        {!task ? (
          <>
            <div 
              className={`st-uploader ${dragActive ? 'active' : ''}`}
              onDragEnter={handleDrag}
              onDragLeave={handleDrag}
              onDragOver={handleDrag}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
            >
              <input
                type="file"
                ref={fileInputRef}
                style={{ display: 'none' }}
                accept=".xlsx,.xls"
                onChange={handleFileChange}
              />
              <span className="uploader-icon">📥</span>
              <p className="uploader-text">
                Glissez-déposez un fichier <strong>Excel (.xlsx, .xls)</strong> ou cliquez pour parcourir.
              </p>
              <p className="uploader-limit">Format attendu : modèle d\'import Excel.</p>
            </div>

            {file && (
              <div className="file-box">
                <span className="file-box-name" title={file.name}>{file.name}</span>
                <button className="btn-file-remove" onClick={() => setFile(null)} title="Retirer le fichier">
                  ✕
                </button>
              </div>
            )}

            <button 
              className="st-button-primary" 
              disabled={!file || uploading}
              onClick={handleUpload}
            >
              {uploading ? '⏳ Lecture en cours...' : 'Lancer l\'analyse'}
            </button>
          </>
        ) : (
          <>
            <div className="file-box" style={{ marginTop: 0 }}>
              <span className="file-box-name" title={task.originalFileName}>{task.originalFileName}</span>
              <button className="btn-file-remove" onClick={handleReset} title="Changer de fichier">
                Recommencer
              </button>
            </div>

            {/* Progress Container */}
            <div className="st-progress-box">
              <div className="st-progress-text">
                <span>
                  {task.status === 'running' && '⚡ Scanning...'}
                  {task.status === 'paused' && '⏸️ Suspendu'}
                  {task.status === 'completed' && '✅ Terminé'}
                  {task.status === 'failed' && '❌ Échec'}
                </span>
                <span>{task.progress}%</span>
              </div>
              <div className="st-progress-bar-bg">
                <div 
                  className="st-progress-bar-fill" 
                  style={{ width: `${task.progress}%` }}
                />
              </div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '6px', textAlign: 'right' }}>
                {task.processed} / {task.total} traités
              </div>
            </div>

            {/* Controls */}
            <div className="btn-control-group" style={{ marginTop: 0 }}>
              {task.status === 'running' ? (
                <button className="st-button-secondary" onClick={handlePauseTask}>
                  ⏸️ Pause
                </button>
              ) : task.status === 'paused' || task.status === 'idle' ? (
                <button className="st-button-primary" onClick={handleStartTask} disabled={task.processed >= task.total}>
                  ▶️ Reprendre
                </button>
              ) : (
                <button className="st-button-secondary" disabled>
                  ▶️ Reprendre
                </button>
              )}
            </div>

            {/* Download */}
            <button 
              className="st-button-primary st-button-success" 
              onClick={handleDownload}
              disabled={task.processed === 0}
            >
              📥 Télécharger le fichier à jour
            </button>
          </>
        )}
      </aside>

      {/* Main Content Area */}
      <main className="main-content">
        <h1 className="main-title">Analyseur de Balises Web</h1>
        
        {task && (
          <div className="metrics-container" style={{ animation: 'fadeIn 0.3s ease' }}>
            <div className="st-metric">
              <div className="st-metric-label">Total URLs</div>
              <div className="st-metric-value">{task.total}</div>
            </div>
            <div className="st-metric">
              <div className="st-metric-label">Balises détectées</div>
              <div className="st-metric-value success">{task.detectedCount}</div>
            </div>
            <div className="st-metric">
              <div className="st-metric-label">Organic (Sans balise)</div>
              <div className="st-metric-value info">{task.organicCount}</div>
            </div>
            <div className="st-metric">
              <div className="st-metric-label">GTM Trouvés</div>
              <div className="st-metric-value" style={{ color: 'var(--accent-secondary)' }}>{task.gtmCount}</div>
            </div>
            <div className="st-metric">
              <div className="st-metric-label">Google Ads Trouvés</div>
              <div className="st-metric-value" style={{ color: '#ec4899' }}>{task.gadsCount}</div>
            </div>
            <div className="st-metric">
              <div className="st-metric-label">Erreurs de connexion</div>
              <div className="st-metric-value error">{task.errorsCount}</div>
            </div>
          </div>
        )}

        <div className="st-card table-card">
          <h2 style={{ fontSize: '1.1rem', fontWeight: 600, marginBottom: '1rem' }}>📋 Table des résultats</h2>
          
          {task ? (
            <>
              {/* Search and Filters */}
              <div className="table-controls">
                <div className="st-search">
                  <span className="st-search-icon">🔍</span>
                  <input
                    type="text"
                    className="st-search-input"
                    placeholder="Filtrer par entreprise ou URL..."
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setCurrentPage(1);
                    }}
                  />
                </div>
                <select
                  className="st-select"
                  value={filterStatus}
                  onChange={(e) => {
                    setFilterStatus(e.target.value);
                    setCurrentPage(1);
                  }}
                >
                  <option value="all">Tous ({task.results.length})</option>
                  <option value="detected">Balise détectée ({task.detectedCount})</option>
                  <option value="organic">Organic ({task.organicCount})</option>
                  <option value="gtm">GTM Détecté ({task.gtmCount})</option>
                  <option value="gads">Google Ads Détecté ({task.gadsCount})</option>
                  <option value="error">Erreurs ({task.errorsCount})</option>
                  <option value="pending">En attente ({task.total - task.processed})</option>
                </select>
              </div>

              {/* Dataframe style Table */}
              <div className="dataframe-container">
                {currentItems.length > 0 ? (
                  <table className="st-dataframe">
                    <thead>
                      <tr>
                        <th style={{ width: '60px' }}>Row</th>
                        <th>Société</th>
                        <th>URL</th>
                        <th>Téléphone</th>
                        <th>Autres numéros</th>
                        <th>GTM</th>
                        <th>Google Ads</th>
                        <th>Signal</th>
                      </tr>
                    </thead>
                    <tbody>
                      {currentItems.map((item, index) => (
                        <tr key={index}>
                          <td style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>{item.row}</td>
                          <td style={{ fontWeight: 600 }}>{item.company}</td>
                          <td>
                            <a 
                              href={item.url.startsWith('http') ? item.url : `https://${item.url}`} 
                              target="_blank" 
                              rel="noopener noreferrer"
                              style={{ color: 'var(--accent-secondary)', textDecoration: 'underline' }}
                            >
                              {item.url}
                            </a>
                            {item.status === 'error' && (
                              <div style={{ color: 'var(--color-error)', fontSize: '0.72rem', marginTop: '2px' }}>
                                ⚠️ {item.errorMessage}
                              </div>
                            )}
                          </td>
                          <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                            {item.phone || <span style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>Absent</span>}
                          </td>
                          <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                            {item.otherPhones || <span style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>Absent</span>}
                          </td>
                          <td>
                            {item.status === 'pending' ? (
                              <span className="st-badge warning">En attente</span>
                            ) : item.gtm !== 'Absent' ? (
                              <span className="st-badge code">{item.gtm}</span>
                            ) : (
                              <span className="st-badge neutral">Absent</span>
                            )}
                          </td>
                          <td>
                            {item.status === 'pending' ? (
                              <span className="st-badge warning">En attente</span>
                            ) : item.gads !== 'Absent' ? (
                              <span className="st-badge code">{item.gads}</span>
                            ) : (
                              <span className="st-badge neutral">Absent</span>
                            )}
                          </td>
                          <td>
                            {item.status === 'pending' ? (
                              <span className="st-badge warning">En cours</span>
                            ) : item.signal === 'Balise détectée' ? (
                              <span className="st-badge success">Balise détectée</span>
                            ) : (
                              <span className="st-badge neutral">Organic</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div className="st-empty">
                    <span className="st-empty-icon">🔍</span>
                    <p className="uploader-text">Aucun résultat trouvé pour cette recherche.</p>
                  </div>
                )}
              </div>

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="st-pagination">
                  <span>
                    Affichage de {indexOfFirstItem + 1} à {Math.min(indexOfLastItem, filteredResults.length)} sur {filteredResults.length} entrées
                  </span>
                  <div className="pagination-buttons">
                    <button 
                      className="pagination-btn"
                      onClick={() => handlePageChange(1)}
                      disabled={currentPage === 1}
                    >
                      ⏮️
                    </button>
                    <button 
                      className="pagination-btn"
                      onClick={() => handlePageChange(currentPage - 1)}
                      disabled={currentPage === 1}
                    >
                      ◀️
                    </button>
                    <span style={{ padding: '0 6px', fontWeight: 600 }}>
                      {currentPage} / {totalPages}
                    </span>
                    <button 
                      className="pagination-btn"
                      onClick={() => handlePageChange(currentPage + 1)}
                      disabled={currentPage === totalPages}
                    >
                      ▶️
                    </button>
                    <button 
                      className="pagination-btn"
                      onClick={() => handlePageChange(totalPages)}
                      disabled={currentPage === totalPages}
                    >
                      ⏭️
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="st-empty">
              <span className="st-empty-icon">📊</span>
              <p className="uploader-text">Importez un fichier Excel dans la barre latérale pour lancer l'analyse.</p>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
