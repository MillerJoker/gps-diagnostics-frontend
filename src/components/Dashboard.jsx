import { useState, useEffect, Fragment, cloneElement } from 'react';
import { flushSync } from 'react-dom';
import {
  AlertTriangle, CheckCircle, FileText, Download, BarChart2, PieChart as PieIcon,
  Activity, ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, ChevronsDownUp, ChevronsUpDown,
  ShieldAlert, BatteryCharging, Search
} from 'lucide-react';
import {
  PieChart, Pie, Cell, Tooltip, Legend, ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid,
  LineChart, Line, ReferenceLine, ReferenceArea
} from 'recharts';

// Los colores del gráfico coinciden con los de los badges de severidad
const SEVERITY_COLORS = {
  'Crítica': '#0f172a',
  'Alta': '#f59e0b',
  'Media': '#0ea5e9',
  'Baja': '#94a3b8'
};
const FAULT_COLORS = ['#0f172a', '#06b6d4', '#0284c7', '#38bdf8', '#cbd5e1'];

const ESTILO_SEVERIDAD = {
  'Crítica': 'bg-slate-900 text-cyan-400 border-slate-900',
  'Alta': 'bg-amber-100 text-amber-800 border-amber-300',
  'Media': 'bg-sky-100 text-sky-800 border-sky-300',
  'Baja': 'bg-slate-100 text-slate-600 border-slate-300'
};
const ESTILO_SEVERIDAD_DEFECTO = ESTILO_SEVERIDAD['Baja'];
const ESTILO_FILTRO_ACTIVO = 'bg-cyan-50 text-cyan-700 border-cyan-300';

const ORDEN_SEVERIDAD = ['Crítica', 'Alta', 'Media', 'Baja'];

// Hojas con más eventos que este número arrancan colapsadas
const UMBRAL_COLAPSO_INICIAL = 10;
// Eventos por página en cada tabla
const TAMANO_PAGINA = 25;

// Umbrales del candado: mantener sincronizados con config/rules.json
const UMBRALES_CANDADO = { minimo: 12.6, carga: 13.5 };
const REGLA_CORTE_ENERGIA = 'ERR_BATERIA_DESCONECTADA';

/* ------------------------------ Utilidades ------------------------------ */

const formatearDuracion = (min) => {
  if (min === null || min === undefined || min <= 0) return '—';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
};

// Si inicio y fin son del mismo día, el fin muestra solo la hora.
// Cada mitad no se parte, así que al imprimir el salto de línea cae entre inicio y fin.
function Periodo({ inicio, fin }) {
  if (inicio === fin) return <span className="whitespace-nowrap">{inicio}</span>;
  const [fechaIni] = inicio.split(' ');
  const [fechaFin, horaFin] = fin.split(' ');
  return (
    <>
      <span className="whitespace-nowrap">{inicio}</span>{' '}
      <span className="whitespace-nowrap">→ {fechaIni === fechaFin ? horaFin : fin}</span>
    </>
  );
}

const normalizar = (texto) =>
  String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// "2026/09/20 00:03:28" -> "2026-09-20T00:03:28" (comparable como texto). null si no se puede.
const aIso = (texto) => {
  const f = String(texto).match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (!f) return null;
  const h = String(texto).match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  const p = (n) => String(n).padStart(2, '0');
  return `${f[1]}-${p(f[2])}-${p(f[3])}T${h ? `${p(h[1])}:${h[2]}:${p(h[3] || 0)}` : '00:00:00'}`;
};

// Los <input type="datetime-local"> entregan "YYYY-MM-DDTHH:MM"; completamos los segundos
const conSegundos = (valor, segundos) => (valor.length === 16 ? `${valor}:${segundos}` : valor);

const crearFiltrosVacios = () => ({
  severidades: new Set(),
  fallos: new Set(),
  desde: '',
  hasta: '',
  texto: ''
});

const eventoCumpleFiltros = (ev, f) => {
  if (f.severidades.size && !f.severidades.has(ev.severidad)) return false;
  if (f.fallos.size && !f.fallos.has(ev.errorDetectado)) return false;

  if (f.desde || f.hasta) {
    const ini = aIso(ev.inicio);
    const fin = aIso(ev.fin);
    if (!ini || !fin) return false;
    // El evento entra si su periodo se cruza con el rango elegido
    if (f.desde && fin < conSegundos(f.desde, '00')) return false;
    if (f.hasta && ini > conSegundos(f.hasta, '59')) return false;
  }

  const q = normalizar(f.texto).trim();
  if (q && !normalizar(`${ev.errorDetectado} ${ev.sugerencia}`).includes(q)) return false;

  return true;
};

const etiquetaTiempo = (fechaYHora, incluirFecha) => {
  const [fecha = '', hora = ''] = String(fechaYHora).split(' ');
  const h = hora.slice(0, 5);
  return incluirFecha ? `${fecha.slice(5)} ${h}` : h;
};

/* ------------------------------ Componentes ----------------------------- */

// En pantalla el gráfico se adapta al contenedor; al imprimir se dibuja con un tamaño fijo
// que cabe en una hoja A4 vertical, porque la medición automática no se actualiza a tiempo.
const ANCHO_IMPRESION = 640;
const ALTO_IMPRESION = 240;

function Responsivo({ imprimiendo, alto = 300, children }) {
  if (imprimiendo) {
    return cloneElement(children, { width: ANCHO_IMPRESION, height: ALTO_IMPRESION });
  }
  return <ResponsiveContainer width="100%" height={alto}>{children}</ResponsiveContainer>;
}

const SeveridadBadge = ({ severidad }) => (
  <span className={`badge-severidad px-4 py-2 rounded-xl text-xs font-black tracking-widest uppercase border whitespace-nowrap ${
    ESTILO_SEVERIDAD[severidad] || ESTILO_SEVERIDAD_DEFECTO
  }`}>
    {severidad}
  </span>
);

function Chip({ activa, estiloActivo, onClick, conteo, children }) {
  return (
    <button
      type="button"
      aria-pressed={activa}
      onClick={onClick}
      className={`flex items-center gap-2 px-4 py-1.5 rounded-full text-sm font-bold border transition-colors ${
        activa ? estiloActivo : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400 hover:text-slate-900'
      }`}
    >
      {children}
      <span className={`text-xs font-bold ${activa ? 'opacity-80' : 'text-slate-400'}`}>{conteo}</span>
    </button>
  );
}

const TooltipVoltaje = ({ active, payload }) => {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="bg-white rounded-2xl shadow-xl px-4 py-3 text-sm">
      <div className="font-bold text-slate-900">
        {p.v === null ? 'Sin lectura' : `${Number(p.v.toFixed(2))} V`}
      </div>
      <div className="text-slate-500">{p.fechaYHora}</div>
      <div className="font-mono text-xs text-slate-400">Fila {p.fila}</div>
    </div>
  );
};

function GraficoVoltaje({ hoja, esCandado, mostrarHoja, imprimiendo }) {
  const { serie, minimo, maximo, sinLectura, total, reducida } = hoja.voltaje;
  const cortes = hoja.eventos.filter(ev => ev.reglaId === REGLA_CORTE_ENERGIA);
  const titulo = mostrarHoja ? `VOLTAJE DE BATERÍA: ${hoja.hojaAnalizada}` : 'VOLTAJE DE BATERÍA';

  const diaInicial = serie[0].fechaYHora.split(' ')[0];
  const diaFinal = serie[serie.length - 1].fechaYHora.split(' ')[0];
  const variosDias = diaInicial !== diaFinal;

  // El eje X usa el número de fila; el rótulo muestra la hora del punto más cercano
  const etiquetaPorFila = (fila) => {
    let cercano = serie[0];
    for (const p of serie) {
      if (Math.abs(p.fila - fila) < Math.abs(cercano.fila - fila)) cercano = p;
    }
    return etiquetaTiempo(cercano.fechaYHora, variosDias);
  };

  const encabezado = (
    <h3 className="font-black text-slate-900 mb-2 flex items-center gap-3 tracking-tight">
      <div className="bg-slate-100 p-2 rounded-xl text-slate-600"><BatteryCharging className="w-5 h-5" /></div>
      {titulo}
    </h3>
  );

  if (minimo === null) {
    return (
      <div className="tarjeta-reporte bg-white p-8 rounded-3xl shadow-xl shadow-slate-200/40 border border-slate-100 break-inside-avoid">
        {encabezado}
        <p className="text-sm text-slate-500">
          Los {total} registros de esta hoja no tienen lectura de batería. Revisa la alimentación del dispositivo.
        </p>
      </div>
    );
  }

  const yMin = (dataMin) => Math.floor(Math.min(dataMin, esCandado ? UMBRALES_CANDADO.minimo : dataMin) - 0.5);
  const yMax = (dataMax) => Math.ceil(Math.max(dataMax, esCandado ? UMBRALES_CANDADO.carga : dataMax) + 0.5);

  return (
    <div className="tarjeta-reporte bg-white p-8 rounded-3xl shadow-xl shadow-slate-200/40 border border-slate-100 break-inside-avoid">
      {encabezado}
      <p className="text-sm text-slate-500 mb-6">
        Mínimo {Number(minimo.toFixed(2))} V, máximo {Number(maximo.toFixed(2))} V
        {sinLectura > 0 && <>, sin lectura en {sinLectura} de {total} registros</>}
      </p>

      <div style={{ minHeight: imprimiendo ? 0 : 300, width: '100%' }}>
        <Responsivo imprimiendo={imprimiendo}>
          <LineChart data={serie} margin={{ top: 10, right: 30, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
            <XAxis
              dataKey="fila" type="number" domain={['dataMin', 'dataMax']} allowDecimals={false}
              tickFormatter={etiquetaPorFila} minTickGap={40}
              tick={{ fill: '#94a3b8', fontSize: 12 }} axisLine={false} tickLine={false}
            />
            <YAxis
              domain={[yMin, yMax]} unit=" V" width={60}
              tick={{ fill: '#94a3b8', fontSize: 12 }} axisLine={false} tickLine={false}
            />
            <Tooltip content={<TooltipVoltaje />} cursor={{ stroke: '#cbd5e1' }} />

            {cortes.map((ev, i) => (
              <ReferenceArea
                key={i} x1={ev.filaInicio - 0.5} x2={ev.filaFin + 0.5}
                fill="#fecaca" fillOpacity={0.6} ifOverflow="hidden"
              />
            ))}

            {esCandado && (
              <ReferenceLine
                y={UMBRALES_CANDADO.minimo} stroke="#d97706" strokeDasharray="5 4"
                label={{ value: `${UMBRALES_CANDADO.minimo} V mínimo`, position: 'insideBottomRight', fill: '#b45309', fontSize: 11 }}
              />
            )}
            {esCandado && (
              <ReferenceLine
                y={UMBRALES_CANDADO.carga} stroke="#0891b2" strokeDasharray="5 4"
                label={{ value: `${UMBRALES_CANDADO.carga} V en carga`, position: 'insideTopRight', fill: '#0e7490', fontSize: 11 }}
              />
            )}

            <Line
              type="linear" dataKey="v" stroke="#0f172a" strokeWidth={2.5}
              dot={serie.length <= 200 ? { r: 2.5, fill: '#0f172a', strokeWidth: 0 } : false}
              activeDot={{ r: 5 }} connectNulls={false} isAnimationActive={false}
            />
          </LineChart>
        </Responsivo>
      </div>

      {(cortes.length > 0 || reducida) && (
        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-500">
          {cortes.length > 0 && (
            <span className="flex items-center gap-2">
              <span className="inline-block w-4 h-3 rounded-sm bg-red-200"></span>
              Corte de energía principal (sin lectura de batería)
            </span>
          )}
          {reducida && <span>Gráfico simplificado: se conservan las caídas y los cortes de cada tramo.</span>}
        </div>
      )}
    </div>
  );
}

/* -------------------------------- Dashboard ------------------------------ */

export default function Dashboard({ reporte, onReset }) {
  const { vehiculo, resumenEjecutivo, reglasConError = [] } = reporte.informeProfesional;
  const hojas = reporte.detallesTecnicos;
  const todosLosEventos = hojas.flatMap(hoja => hoja.eventos);

  const [filtros, setFiltros] = useState(crearFiltrosVacios);
  // Hojas abiertas (índices) y eventos con detalle de filas desplegado ("hoja-evento")
  const [hojasAbiertas, setHojasAbiertas] = useState(() => new Set(
    hojas.flatMap((h, i) => (h.eventos.length <= UMBRAL_COLAPSO_INICIAL ? [i] : []))
  ));
  const [eventosAbiertos, setEventosAbiertos] = useState(() => new Set());
  const [paginas, setPaginas] = useState({});
  const [imprimiendo, setImprimiendo] = useState(false);
  const [fechaImpresion, setFechaImpresion] = useState(null);

  // Al imprimir se muestran todas las páginas de cada tabla
  useEffect(() => {
    const antes = () => flushSync(() => { setImprimiendo(true); setFechaImpresion(new Date()); });
    const despues = () => setImprimiendo(false);
    window.addEventListener('beforeprint', antes);
    window.addEventListener('afterprint', despues);
    return () => {
      window.removeEventListener('beforeprint', antes);
      window.removeEventListener('afterprint', despues);
    };
  }, []);

  /* ---- Filtros ---- */
  const actualizarFiltros = (cambios) => {
    setFiltros(prev => ({ ...prev, ...cambios }));
    setPaginas({});
  };
  const alternarEnFiltro = (campo, valor) => {
    const siguiente = new Set(filtros[campo]);
    siguiente.has(valor) ? siguiente.delete(valor) : siguiente.add(valor);
    actualizarFiltros({ [campo]: siguiente });
  };
  const quitarFiltros = () => { setFiltros(crearFiltrosVacios()); setPaginas({}); };

  const hayFiltro = filtros.severidades.size > 0 || filtros.fallos.size > 0
    || Boolean(filtros.desde) || Boolean(filtros.hasta) || filtros.texto.trim() !== '';

  const eventosPorSeveridad = todosLosEventos.reduce((acc, ev) => {
    acc[ev.severidad] = (acc[ev.severidad] || 0) + 1;
    return acc;
  }, {});
  const severidadesPresentes = [
    ...ORDEN_SEVERIDAD,
    ...Object.keys(eventosPorSeveridad).filter(s => !ORDEN_SEVERIDAD.includes(s))
  ].filter(s => eventosPorSeveridad[s]);

  const eventosPorFallo = todosLosEventos.reduce((acc, ev) => {
    acc[ev.errorDetectado] = (acc[ev.errorDetectado] || 0) + 1;
    return acc;
  }, {});
  const fallosPresentes = Object.keys(eventosPorFallo);

  // Eventos visibles por hoja (conservando el índice original para el desplegado)
  const visiblesPorHoja = hojas.map(h =>
    h.eventos.map((ev, i) => ({ ev, i })).filter(({ ev }) => eventoCumpleFiltros(ev, filtros))
  );
  const totalVisibles = visiblesPorHoja.reduce((acc, v) => acc + v.length, 0);
  const hojasConEventos = visiblesPorHoja.map((v, i) => (v.length > 0 ? i : null)).filter(i => i !== null);
  const todoAbierto = hojasConEventos.every(i => hojasAbiertas.has(i));

  /* ---- Desplegados ---- */
  const alternar = (setter, clave) => setter(prev => {
    const next = new Set(prev);
    next.has(clave) ? next.delete(clave) : next.add(clave);
    return next;
  });

  const alternarTodo = () => {
    setHojasAbiertas(todoAbierto ? new Set() : new Set(hojasConEventos));
    if (todoAbierto) setEventosAbiertos(new Set());
  };

  const irAPagina = (idx, pagina) => setPaginas(prev => ({ ...prev, [idx]: pagina }));

  /* ---- Gráficos (siempre sobre el diagnóstico completo) ---- */
  const conteoSeveridad = todosLosEventos.reduce((acc, ev) => {
    acc[ev.severidad] = (acc[ev.severidad] || 0) + ev.registros;
    return acc;
  }, {});
  const severidadData = Object.keys(conteoSeveridad).map(key => ({ name: key, value: conteoSeveridad[key] }));

  const conteoFallos = todosLosEventos.reduce((acc, ev) => {
    acc[ev.errorDetectado] = (acc[ev.errorDetectado] || 0) + ev.registros;
    return acc;
  }, {});
  const fallosData = Object.keys(conteoFallos).map(key => ({ name: key, value: conteoFallos[key] }));

  const handleDownloadPDF = () => {
    // Las hojas colapsadas y las páginas de las tablas se expanden al imprimir
    window.print();
  };

  const campoFecha = 'bg-white border border-slate-200 rounded-full px-4 py-1.5 text-sm text-slate-700 focus:outline-none focus:border-cyan-400';

  return (
    <div className="space-y-8 animate-fade-in pb-12 print:pb-0">

      {/* Controles superiores (no aparecen en el PDF) */}
      <div className="print:hidden flex flex-col sm:flex-row justify-between items-center bg-white/70 backdrop-blur-md p-4 rounded-3xl shadow-lg shadow-slate-200/50 border border-white">
        <button
          onClick={onReset}
          className="group flex items-center gap-2 text-slate-500 hover:text-slate-900 font-bold transition-all px-4 py-2 rounded-full hover:bg-slate-100"
        >
          <ArrowLeft className="w-5 h-5 group-hover:-translate-x-1 transition-transform" />
          Nuevo Análisis
        </button>
        <button
          onClick={handleDownloadPDF}
          className="mt-4 sm:mt-0 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white px-6 py-3 rounded-full font-bold flex items-center gap-2 transition-all shadow-lg hover:shadow-cyan-500/30 hover:-translate-y-0.5"
        >
          <Download className="w-5 h-5" /> Exportar Informe
        </button>
      </div>

      <div id="reporte-pdf-container" className="space-y-8">

        {fechaImpresion && (
          <p className="hidden print:block text-xs text-slate-400">
            Informe generado el {fechaImpresion.toLocaleString('es-EC', { dateStyle: 'long', timeStyle: 'short' })}
          </p>
        )}

        {/* Aviso: reglas que fallaron al evaluarse */}
        {reglasConError.length > 0 && (
          <div className="print:hidden bg-amber-50 border border-amber-200 text-amber-900 p-6 rounded-3xl flex gap-4">
            <ShieldAlert className="w-6 h-6 shrink-0 text-amber-500 mt-0.5" />
            <div>
              <h3 className="font-black tracking-tight">Algunas reglas no se pudieron evaluar</h3>
              <p className="text-sm mt-1 mb-3">
                El diagnóstico puede estar incompleto. Revisa la condición de estas reglas en <code className="font-mono">rules.json</code>:
              </p>
              <ul className="text-sm space-y-1">
                {reglasConError.map(r => (
                  <li key={r.id}>
                    <span className="font-bold">{r.nombre}</span>
                    <span className="font-mono text-xs text-amber-700"> ({r.id})</span>
                    {' '}— {r.mensaje} · {r.ocurrencias} {r.ocurrencias === 1 ? 'registro' : 'registros'}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {/* Fila 1: Tarjetas ejecutivas */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <div className="group tarjeta-reporte bg-white p-8 rounded-3xl shadow-xl shadow-slate-200/40 border border-slate-100 hover:border-cyan-200 transition-all duration-300">
            <div className="flex items-center gap-4 border-b border-slate-100 pb-4 mb-6">
              <div className="bg-cyan-50 p-3 rounded-2xl text-cyan-500">
                <FileText className="w-7 h-7" />
              </div>
              <h2 className="text-xl font-black text-slate-900 tracking-tight">DATOS DEL VEHÍCULO</h2>
            </div>
            <ul className="space-y-4 text-slate-600 font-medium">
              <li className="flex justify-between items-center bg-slate-50 p-3 rounded-xl">
                <span>Placas Vehiculares</span>
                <span className="font-mono text-cyan-700 font-black bg-cyan-50 px-4 py-1.5 rounded-lg border border-cyan-100">{vehiculo.placas}</span>
              </li>
              <li className="flex justify-between items-center bg-slate-50 p-3 rounded-xl">
                <span>Nombre Asignado</span> <span className="font-bold text-slate-900">{vehiculo.nombre}</span>
              </li>
              <li className="flex justify-between items-center bg-slate-50 p-3 rounded-xl">
                <span>Grupo/Flota</span> <span className="font-bold text-slate-900">{vehiculo.grupo}</span>
              </li>
            </ul>
          </div>

          <div className="group tarjeta-reporte bg-white p-8 rounded-3xl shadow-xl shadow-slate-200/40 border border-slate-100 hover:border-cyan-200 transition-all duration-300 flex flex-col justify-between">
            <div className="flex items-center gap-4 border-b border-slate-100 pb-4 mb-6">
              <div className={`p-3 rounded-2xl ${resumenEjecutivo.nivelUrgencia.includes('ALTA') ? 'bg-red-50 text-red-500' : 'bg-cyan-50 text-cyan-500'}`}>
                <AlertTriangle className="w-7 h-7" />
              </div>
              <h2 className="text-xl font-black text-slate-900 tracking-tight">ESTADO GENERAL</h2>
            </div>

            <div className="flex justify-between items-end bg-slate-50/50 p-6 rounded-2xl border border-slate-50">
              <div>
                <span className="block text-xs font-bold text-slate-400 uppercase tracking-widest mb-2">Urgencia</span>
                <span className={`text-xl sm:text-2xl font-black tracking-tight ${resumenEjecutivo.nivelUrgencia.includes('ALTA') ? 'text-red-500' : 'text-cyan-600'}`}>
                  {resumenEjecutivo.nivelUrgencia}
                </span>
              </div>
              <div className="text-right">
                <span className="block text-xs font-bold text-slate-400 uppercase tracking-widest mb-2">Incidencias</span>
                <span className="numero-incidencias text-6xl font-black tracking-tighter bg-clip-text text-transparent bg-gradient-to-r from-cyan-500 to-blue-600 drop-shadow-sm">
                  {resumenEjecutivo.totalIncidencias}
                </span>
                <span className="block text-xs font-bold text-slate-400 mt-1">
                  en {resumenEjecutivo.totalEventos} {resumenEjecutivo.totalEventos === 1 ? 'evento' : 'eventos'}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Fila 2: Gráficos */}
        {todosLosEventos.length > 0 && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            <div className="tarjeta-reporte bg-white p-8 rounded-3xl shadow-xl shadow-slate-200/40 border border-slate-100">
              <h3 className="font-black text-slate-900 mb-8 flex items-center gap-3 tracking-tight">
                <div className="bg-slate-100 p-2 rounded-xl text-slate-600"><PieIcon className="w-5 h-5" /></div>
                DISTRIBUCIÓN DE SEVERIDAD
              </h3>
              <div style={{ minHeight: imprimiendo ? 0 : 300, width: '100%' }}>
                <Responsivo imprimiendo={imprimiendo}>
                  <PieChart>
                    <Pie isAnimationActive={!imprimiendo} data={severidadData} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={70} outerRadius={100} paddingAngle={8}>
                      {severidadData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={SEVERITY_COLORS[entry.name] || '#cbd5e1'} stroke="transparent" />
                      ))}
                    </Pie>
                    <Tooltip cursor={false} contentStyle={{ borderRadius: '16px', border: 'none', boxShadow: '0 20px 25px -5px rgb(0 0 0 / 0.1)', padding: '12px 20px', fontWeight: 'bold' }} />
                    <Legend iconType="circle" wrapperStyle={{ paddingTop: '20px' }} />
                  </PieChart>
                </Responsivo>
              </div>
            </div>

            <div className="tarjeta-reporte bg-white p-8 rounded-3xl shadow-xl shadow-slate-200/40 border border-slate-100">
              <h3 className="font-black text-slate-900 mb-8 flex items-center gap-3 tracking-tight">
                <div className="bg-slate-100 p-2 rounded-xl text-slate-600"><BarChart2 className="w-5 h-5" /></div>
                FRECUENCIA DE FALLOS
              </h3>
              <div style={{ minHeight: imprimiendo ? 0 : 300, width: '100%' }}>
                <Responsivo imprimiendo={imprimiendo}>
                  <BarChart data={fallosData} layout="vertical" margin={{ top: 0, right: 30, left: 10, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" horizontal={false} />
                    <XAxis type="number" tick={{ fill: '#94a3b8', fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis dataKey="name" type="category" width={140} tick={{ fontSize: 12, fill: '#334155', fontWeight: 700 }} axisLine={false} tickLine={false} />
                    <Tooltip cursor={{ fill: '#f8fafc' }} contentStyle={{ borderRadius: '16px', border: 'none', boxShadow: '0 20px 25px -5px rgb(0 0 0 / 0.1)', fontWeight: 'bold' }} />
                    <Bar isAnimationActive={!imprimiendo} dataKey="value" radius={[0, 10, 10, 0]} barSize={28}>
                      {fallosData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={FAULT_COLORS[index % FAULT_COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </Responsivo>
              </div>
            </div>
          </div>
        )}

        {/* Voltaje de batería en el tiempo (una tarjeta por hoja con lecturas) */}
        {hojas.filter(h => h.voltaje).map((hoja, _, conVoltaje) => (
          <GraficoVoltaje
            key={hoja.hojaAnalizada}
            hoja={hoja}
            esCandado={Boolean(vehiculo.esCandado)}
            mostrarHoja={conVoltaje.length > 1}
            imprimiendo={imprimiendo}
          />
        ))}

        {/* Recomendaciones */}
        {resumenEjecutivo.causasRaizSugeridas.length > 0 && (
          <div className="tarjeta-reporte bg-gradient-to-r from-slate-900 to-slate-800 p-8 rounded-3xl shadow-2xl text-white">
            <h3 className="font-black mb-6 tracking-wide flex items-center gap-3 text-cyan-400">
              <CheckCircle className="w-6 h-6" /> RECOMENDACIONES TÉCNICAS
            </h3>
            <ul className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {resumenEjecutivo.causasRaizSugeridas.map((causa, idx) => (
                <li key={idx} className="flex items-center gap-4 bg-white/10 p-4 rounded-2xl">
                  <div className="w-2.5 h-2.5 rounded-full bg-cyan-400"></div>
                  <span className="font-medium tracking-wide">{causa}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Filtros de los eventos */}
        {todosLosEventos.length > 0 && (
          <div className="print:hidden bg-white p-6 rounded-3xl shadow-lg shadow-slate-200/40 border border-slate-100 space-y-4">
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtrar por severidad">
              <span className="text-sm font-bold text-slate-400 w-20">Severidad</span>
              {severidadesPresentes.map(sev => (
                <Chip
                  key={sev}
                  activa={filtros.severidades.has(sev)}
                  estiloActivo={ESTILO_SEVERIDAD[sev] || ESTILO_SEVERIDAD_DEFECTO}
                  conteo={eventosPorSeveridad[sev]}
                  onClick={() => alternarEnFiltro('severidades', sev)}
                >
                  {sev}
                </Chip>
              ))}
            </div>

            {fallosPresentes.length > 1 && (
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtrar por tipo de fallo">
                <span className="text-sm font-bold text-slate-400 w-20">Fallo</span>
                {fallosPresentes.map(fallo => (
                  <Chip
                    key={fallo}
                    activa={filtros.fallos.has(fallo)}
                    estiloActivo={ESTILO_FILTRO_ACTIVO}
                    conteo={eventosPorFallo[fallo]}
                    onClick={() => alternarEnFiltro('fallos', fallo)}
                  >
                    {fallo}
                  </Chip>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
              <label className="relative">
                <span className="sr-only">Buscar por fallo o sugerencia</span>
                <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={filtros.texto}
                  onChange={e => actualizarFiltros({ texto: e.target.value })}
                  placeholder="Buscar fallo o sugerencia"
                  className="bg-white border border-slate-200 rounded-full pl-10 pr-4 py-1.5 text-sm text-slate-700 w-64 focus:outline-none focus:border-cyan-400"
                />
              </label>
              <label className="flex items-center gap-2 text-sm font-bold text-slate-400">
                Desde
                <input
                  type="datetime-local" value={filtros.desde} max={filtros.hasta || undefined}
                  onChange={e => actualizarFiltros({ desde: e.target.value })}
                  className={campoFecha}
                />
              </label>
              <label className="flex items-center gap-2 text-sm font-bold text-slate-400">
                Hasta
                <input
                  type="datetime-local" value={filtros.hasta} min={filtros.desde || undefined}
                  onChange={e => actualizarFiltros({ hasta: e.target.value })}
                  className={campoFecha}
                />
              </label>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-slate-100">
              <p className="text-sm text-slate-500" aria-live="polite">
                Mostrando {totalVisibles} de {todosLosEventos.length} {todosLosEventos.length === 1 ? 'evento' : 'eventos'}
                {hayFiltro && (
                  <button
                    type="button"
                    onClick={quitarFiltros}
                    className="ml-3 font-bold text-cyan-700 hover:text-cyan-900 underline underline-offset-2"
                  >
                    Quitar filtros
                  </button>
                )}
              </p>
              {hojasConEventos.length > 0 && (
                <button
                  onClick={alternarTodo}
                  className="flex items-center gap-2 text-sm font-bold text-slate-500 hover:text-slate-900 px-4 py-2 rounded-full hover:bg-slate-100 transition-colors self-end sm:self-auto"
                >
                  {todoAbierto
                    ? <><ChevronsDownUp className="w-4 h-4" /> Colapsar todo</>
                    : <><ChevronsUpDown className="w-4 h-4" /> Expandir todo</>}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Ningún evento coincide */}
        {hayFiltro && totalVisibles === 0 && (
          <div className="print:hidden bg-white p-10 rounded-3xl border border-dashed border-slate-300 text-center">
            <p className="font-bold text-slate-900">Ningún evento coincide con los filtros</p>
            <p className="text-sm text-slate-500 mt-1">Amplía el rango de fechas o quita algún filtro.</p>
            <button
              type="button"
              onClick={quitarFiltros}
              className="mt-4 text-sm font-bold text-cyan-700 hover:text-cyan-900 underline underline-offset-2"
            >
              Quitar filtros
            </button>
          </div>
        )}

        {/* Tablas por hoja (colapsables y paginadas) */}
        {hojas.map((hoja, idx) => {
          const visibles = visiblesPorHoja[idx];
          if (visibles.length === 0) return null;

          const registrosVisibles = visibles.reduce((acc, { ev }) => acc + ev.registros, 0);
          const abierta = hojasAbiertas.has(idx);
          const totalPaginas = Math.max(1, Math.ceil(visibles.length / TAMANO_PAGINA));
          const pagina = Math.min(paginas[idx] || 0, totalPaginas - 1);
          const filasMostradas = imprimiendo
            ? visibles
            : visibles.slice(pagina * TAMANO_PAGINA, (pagina + 1) * TAMANO_PAGINA);
          const primero = pagina * TAMANO_PAGINA + 1;
          const ultimo = Math.min((pagina + 1) * TAMANO_PAGINA, visibles.length);

          return (
            <div key={idx} className="tarjeta-tabla bg-white rounded-3xl shadow-xl overflow-hidden mt-8 border border-slate-100">
              <button
                type="button"
                onClick={() => alternar(setHojasAbiertas, idx)}
                aria-expanded={abierta}
                aria-controls={`hoja-${idx}`}
                className="w-full bg-slate-50 hover:bg-slate-100/70 transition-colors p-6 border-b border-slate-100 flex items-center justify-between gap-4 text-left print:hover:bg-slate-50"
              >
                <h3 className="font-black text-slate-900 flex items-center gap-3 tracking-tight">
                  <div className="bg-white p-2 rounded-xl shadow-sm"><Activity className="w-5 h-5 text-cyan-500" /></div>
                  REGISTRO: {hoja.hojaAnalizada}
                </h3>
                <div className="flex items-center gap-3">
                  <span className="bg-white px-4 py-1.5 rounded-full text-xs font-bold text-slate-500 shadow-sm border border-slate-100 whitespace-nowrap">
                    {hayFiltro ? `${visibles.length} de ${hoja.totalEventos}` : hoja.totalEventos} {hoja.totalEventos === 1 ? 'evento' : 'eventos'} · {registrosVisibles} registros
                  </span>
                  <ChevronDown className={`print:hidden w-5 h-5 text-slate-400 transition-transform duration-200 ${abierta ? 'rotate-180' : ''}`} />
                </div>
              </button>

              {/* Si está colapsada se oculta en pantalla, pero se imprime completa */}
              <div id={`hoja-${idx}`} className={abierta ? '' : 'hidden print:block'}>
                <div className="overflow-x-auto print:overflow-visible">
                  <table className="tabla-reporte w-full text-left text-sm">
                    <thead className="bg-white text-slate-400">
                      <tr>
                        <th className="p-5 font-bold uppercase tracking-widest text-[11px]">Filas Excel</th>
                        <th className="p-5 font-bold uppercase tracking-widest text-[11px]">Periodo</th>
                        <th className="p-5 font-bold uppercase tracking-widest text-[11px]">Duración</th>
                        <th className="p-5 font-bold uppercase tracking-widest text-[11px]">Fallo Detectado</th>
                        <th className="p-5 font-bold uppercase tracking-widest text-[11px]">Sugerencia</th>
                        <th className="p-5 font-bold uppercase tracking-widest text-[11px]">Severidad</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                      {filasMostradas.map(({ ev, i }) => {
                        const clave = `${idx}-${i}`;
                        const detalleAbierto = eventosAbiertos.has(clave);
                        const agrupado = ev.registros > 1;

                        return (
                          <Fragment key={clave}>
                            <tr
                              onClick={agrupado ? () => alternar(setEventosAbiertos, clave) : undefined}
                              className={`hover:bg-cyan-50/50 transition-colors ${agrupado ? 'cursor-pointer' : ''}`}
                            >
                              <td className="p-5 font-mono text-slate-400 whitespace-nowrap">
                                {ev.filaInicio === ev.filaFin ? ev.filaInicio : `${ev.filaInicio}–${ev.filaFin}`}
                              </td>
                              <td className="p-5 whitespace-nowrap text-slate-600 font-medium">
                                <Periodo inicio={ev.inicio} fin={ev.fin} />
                              </td>
                              <td className="p-5 whitespace-nowrap text-slate-600 font-medium">
                                {formatearDuracion(ev.duracionMin)}
                              </td>
                              <td className="p-5 font-bold text-slate-900">
                                <div className="flex items-center gap-2">
                                  {ev.errorDetectado}
                                  {agrupado && (
                                    <span className="text-xs font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full whitespace-nowrap">
                                      {ev.registros} registros
                                    </span>
                                  )}
                                  {agrupado && (
                                    <ChevronDown className={`print:hidden w-4 h-4 text-slate-400 transition-transform duration-200 ${detalleAbierto ? 'rotate-180' : ''}`} />
                                  )}
                                </div>
                              </td>
                              <td className="p-5 text-slate-500 min-w-[16rem] max-w-sm">{ev.sugerencia}</td>
                              <td className="p-5"><SeveridadBadge severidad={ev.severidad} /></td>
                            </tr>

                            {agrupado && detalleAbierto && (
                              <tr className="print:hidden bg-slate-50/70">
                                <td colSpan={6} className="px-5 py-4">
                                  <div className="flex flex-wrap gap-2">
                                    {ev.filas.map(f => (
                                      <span key={f.filaExcel} className="text-xs bg-white border border-slate-100 rounded-lg px-3 py-1.5 text-slate-500">
                                        <span className="font-mono font-bold text-slate-700">#{f.filaExcel}</span> {f.fechaYHora}
                                      </span>
                                    ))}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {totalPaginas > 1 && (
                  <div className="print:hidden flex items-center justify-between gap-4 px-6 py-4 border-t border-slate-100 text-sm text-slate-500">
                    <span>Eventos {primero}–{ultimo} de {visibles.length}</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => irAPagina(idx, pagina - 1)}
                        disabled={pagina === 0}
                        aria-label="Página anterior"
                        className="p-2 rounded-full hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-transparent transition-colors"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span className="font-bold text-slate-700 tabular-nums">Página {pagina + 1} de {totalPaginas}</span>
                      <button
                        type="button"
                        onClick={() => irAPagina(idx, pagina + 1)}
                        disabled={pagina >= totalPaginas - 1}
                        aria-label="Página siguiente"
                        className="p-2 rounded-full hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-transparent transition-colors"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}