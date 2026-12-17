"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { aNumero, fmtMonto, fmtNum, hoyRD, type Acuerdo, type Machine, type Moneda } from "@/lib/machines";
import { corteDe, fmtFecha, horasNocturnas, type Cliente } from "@/lib/conduces";
import type { PreciosCorte } from "@/lib/combustible";
import { redondear2 } from "@/lib/combustible";
import { armarCorte, type CargaCorte, type ConduceCorte } from "@/lib/corte";
import type { Parte, Trabajo } from "@/lib/trabajos";
import {
  claveTercero,
  desglose,
  fechaMaxima,
  fechaMinima,
  lineasDesdeGrupo,
  numeroFactura,
  type Factura,
  type LineaFactura,
  type ModoCombustible,
} from "@/lib/facturas";

export type DatosCorte = {
  maquinas: Machine[];
  conduces: ConduceCorte[];
  cargas: CargaCorte[];
  acuerdos: Acuerdo[];
  precios: PreciosCorte[];
  trabajos: Trabajo[];
  partes: Parte[];
};

type Fila = {
  tipo: LineaFactura["tipo"];
  machine_id: string | null;
  descripcion: string;
  horasProg: number | null;
  horas: string;
  tarifa: string;
  monto: string; // para descuento y otros; el descuento se escribe en positivo
  paso: boolean; // dinero de paso: se le entrega completo a otra persona
  beneficiario: string;
  grupo: string; // proyecto o fase bajo la que se agrupa en el PDF
  combustibleHora: number | null; // combustible por hora ya restado del precio
};

const aFila = (l: LineaFactura): Fila => ({
  tipo: l.tipo,
  machine_id: l.machine_id ?? null,
  descripcion: l.descripcion,
  horasProg: l.horas_programa ?? null,
  horas: l.horas == null ? "" : String(l.horas),
  tarifa: l.tarifa == null ? "" : String(l.tarifa),
  monto: l.tipo === "descuento" ? String(Math.abs(l.monto)) : String(l.monto),
  paso: Boolean(l.paso),
  beneficiario: l.beneficiario ?? "",
  grupo: l.grupo ?? "",
  combustibleHora: l.combustible_hora ?? null,
});

function montoFila(f: Fila): number {
  if (f.tipo === "maquina") {
    const h = aNumero(f.horas) ?? 0;
    const t = aNumero(f.tarifa) ?? 0;
    return redondear2(h * t);
  }
  const m = aNumero(f.monto) ?? 0;
  return f.tipo === "descuento" ? -Math.abs(m) : m;
}

type Props = {
  factura: Factura | null; // null = proforma nueva
  clientes: Cliente[];
  facturas: Factura[];
  datos: DatosCorte;
  onClose: () => void;
  onSaved: () => void;
};

export default function FacturaEditor({ factura, clientes, facturas, datos, onClose, onSaved }: Props) {
  const nueva = factura === null;
  const hoy = hoyRD();
  const [clientId, setClientId] = useState(factura?.client_id ?? "");
  const [clave, setClave] = useState(factura?.corte ?? corteDe(hoy).clave);
  const [moneda, setMoneda] = useState<Moneda>(factura?.moneda ?? "USD");
  const [fecha, setFecha] = useState(factura?.fecha_emision ?? hoy);
  const [nota, setNota] = useState(factura?.nota ?? "");
  const [conItbis, setConItbis] = useState(factura ? factura.itbis_pct != null : false);
  const [itbisPct, setItbisPct] = useState(String(factura?.itbis_pct ?? 18));
  const [conRet, setConRet] = useState(factura ? factura.retencion_pct != null : false);
  const [retPct, setRetPct] = useState(String(factura?.retencion_pct ?? 30));
  const [proyecto, setProyecto] = useState(factura?.proyecto ?? "");
  const [ubicacion, setUbicacion] = useState(factura?.ubicacion ?? "");
  const [tasaRef, setTasaRef] = useState(factura?.tasa_ref != null ? String(factura.tasa_ref) : "");
  const [modoComb, setModoComb] = useState<ModoCombustible>("aparte");
  const [filas, setFilas] = useState<Fila[]>(factura ? factura.lineas.map(aFila) : []);
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);

  // Cortes que se pueden escoger: los que tienen horas, más el actual y el anterior.
  const cortes = useMemo(() => {
    const mapa = new Map<string, string>();
    const sumar = (f: string) => {
      const k = corteDe(f);
      mapa.set(k.clave, k.etiqueta);
    };
    datos.conduces.forEach((c) => sumar(c.fecha));
    sumar(hoy);
    if (factura) mapa.set(factura.corte, corteDe(factura.corte).etiqueta);
    return [...mapa.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([c, etiqueta]) => ({ clave: c, etiqueta }));
  }, [datos.conduces, hoy, factura]);

  const precio = datos.precios.find((p) => p.corte === clave) ?? null;
  const conducesPorHora = useMemo(() => datos.conduces.filter((c) => !(c as { parte_id?: string | null }).parte_id), [datos.conduces]);
  const corte = useMemo(
    () => armarCorte(clave, datos.maquinas, conducesPorHora, datos.cargas, datos.acuerdos, precio),
    [clave, datos.maquinas, conducesPorHora, datos.cargas, datos.acuerdos, precio]
  );
  const grupo = corte.grupos.find((g) => g.clienteId === clientId) ?? null;
  const monedasCliente = useMemo(() => {
    const s = new Set<Moneda>();
    grupo?.lineas.forEach((l) => s.add(l.moneda));
    return [...s];
  }, [grupo]);

  // Piscinas (precio cerrado, en pesos) terminadas dentro de este corte para este cliente.
  const piscinas = useMemo(
    () =>
      datos.partes
        .filter((p) => p.terminada_en && corteDe(p.terminada_en).clave === clave)
        .map((p) => ({ p, t: datos.trabajos.find((t) => t.id === p.trabajo_id) }))
        .filter((x) => x.t && x.t.client_id === clientId),
    [datos.partes, datos.trabajos, clave, clientId]
  );

  function traerDelPrograma(mon: Moneda) {
    const ls = (grupo ? lineasDesdeGrupo(grupo, mon, modoComb) : []).map((l): LineaFactura => {
      // Máquina subcontratada que se cobra al mismo precio que se le paga al dueño: es dinero de paso.
      const m = l.tipo === "maquina" ? datos.maquinas.find((x) => x.id === l.machine_id) : undefined;
      if (m && m.propiedad === "Subcontratada" && m.pago_dueno != null && mon === "DOP" && Number(m.pago_dueno) === Number(l.tarifa))
        return { ...l, paso: true, beneficiario: m.dueno ?? "" };
      return l;
    });
    const extra: LineaFactura[] =
      mon === "DOP"
        ? piscinas.map((x) => ({
            tipo: "otro" as const,
            descripcion: `${x.t!.nombre} · ${x.p.nombre} (terminada el ${fmtFecha(x.p.terminada_en!)})`,
            monto: x.p.precio,
          }))
        : [];
    setFilas([...ls, ...extra].map(aFila));
  }

  // En una proforma nueva, al escoger cliente, corte o moneda se traen las líneas del programa.
  useEffect(() => {
    if (!nueva) return;
    if (!clientId) {
      setFilas([]);
      return;
    }
    const mon = monedasCliente.includes(moneda) ? moneda : (monedasCliente[0] ?? moneda);
    if (mon !== moneda) {
      setMoneda(mon);
      return;
    }
    traerDelPrograma(mon);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nueva, clientId, clave, moneda, grupo, piscinas.length, modoComb]);

  // En una proforma nueva, el proyecto y la tasa se sugieren desde el acuerdo y el corte (se pueden cambiar).
  useEffect(() => {
    if (!nueva) return;
    const obra = grupo?.lineas.find((l) => l.obra)?.obra ?? "";
    setProyecto((p) => (p.trim() === "" ? obra : p));
  }, [nueva, grupo]);
  useEffect(() => {
    if (!nueva || moneda !== "USD") return;
    setTasaRef((t) => (t.trim() === "" && precio ? String(precio.tasa_dolar) : t));
  }, [nueva, moneda, precio]);

  const subtotal = redondear2(filas.reduce((t, f) => t + montoFila(f), 0));
  const itbisNum = conItbis ? aNumero(itbisPct) : null;
  const retNum = conItbis && conRet ? aNumero(retPct) : null;
  const dg = desglose([{ monto: subtotal }], itbisNum, retNum);
  const total = dg.total;
  const totalPaso = redondear2(filas.filter((f) => f.paso).reduce((t, f) => t + montoFila(f), 0));
  const nombresTerceros = useMemo(() => {
    const mapa = new Map<string, string>();
    const sumar = (n: string | null | undefined) => {
      if (n && n.trim()) mapa.set(claveTercero(n), n.trim());
    };
    facturas.forEach((fa) => fa.lineas.forEach((l) => l.paso && sumar(l.beneficiario)));
    datos.maquinas.forEach((m) => m.propiedad === "Subcontratada" && sumar(m.dueno));
    return [...mapa.values()].sort();
  }, [facturas, datos.maquinas]);
  // --- Combustible conciliado por máquina ---
  // El cliente y tú concilian los galones; aquí se escriben y el programa recalcula el descuento o el precio por hora.
  const [galConc, setGalConc] = useState<Record<string, string>>({});
  const [precioGalon, setPrecioGalon] = useState("");
  useEffect(() => {
    setPrecioGalon((p) => (p.trim() === "" && precio ? String(precio.precio_diesel_dop) : p));
  }, [precio]);
  const tasaUsada = aNumero(tasaRef) ?? precio?.tasa_dolar ?? null;
  const maquinasConc = useMemo(() => {
    const ids = [...new Set(filas.filter((f) => f.tipo === "maquina" && f.machine_id).map((f) => f.machine_id as string))];
    return ids.map((id) => {
      const nombre = datos.maquinas.find((m) => m.id === id)?.nombre ?? "Máquina";
      const horas = redondear2(
        filas.filter((f) => f.tipo === "maquina" && f.machine_id === id).reduce((t, f) => t + (aNumero(f.horas) ?? 0), 0)
      );
      const galProg = redondear2(
        datos.cargas
          .filter((c) => c.machine_id === id && c.origen === "Cliente" && c.estado === "Aprobado" && corteDe(c.fecha).clave === clave)
          .reduce((t, c) => t + c.galones, 0)
      );
      return { id, nombre, horas, galProg };
    });
  }, [filas, datos.maquinas, datos.cargas, clave]);

  function calcConc(id: string, horas: number) {
    const g = aNumero(galConc[id] ?? "");
    const pg = aNumero(precioGalon);
    if (g == null || pg == null || (moneda === "USD" && !tasaUsada)) return null;
    const costo = redondear2(moneda === "USD" ? (g * pg) / (tasaUsada as number) : g * pg);
    return { g, costo, porHora: horas > 0 ? costo / horas : 0 };
  }

  function aplicarConc(id: string, horas: number) {
    const c = calcConc(id, horas);
    if (!c) return setError("Escribe los galones y el precio del galón (y la tasa del dólar si la factura es en dólares).");
    setError("");
    const nombre = datos.maquinas.find((m) => m.id === id)?.nombre ?? "";
    const hayDescuento = filas.some((f) => f.tipo === "descuento" && f.machine_id === id);
    if (hayDescuento) {
      // Descuento en línea aparte: se cambian los galones y el monto.
      setFilas((fs) =>
        fs.map((f) =>
          f.tipo === "descuento" && f.machine_id === id
            ? { ...f, monto: String(c.costo), descripcion: `Combustible dado por el cliente (${c.g} gal) · ${nombre}` }
            : f
        )
      );
      return;
    }
    // Combustible restado del precio por hora: la tarifa base es la de ahora más lo que ya se le restaba.
    const propia = filas.find((f) => f.tipo === "maquina" && f.machine_id === id);
    const baseAnterior = propia ? (aNumero(propia.tarifa) ?? 0) + (propia.combustibleHora ?? 0) : 0;
    const base = baseAnterior > 0 ? baseAnterior : (grupo?.lineas.find((l) => l.machineId === id)?.tarifa ?? 0);
    if (base <= 0) return setError(`No sé la tarifa base de ${nombre}. Escríbela en las líneas de esa máquina.`);
    const neto = Math.round((base - c.porHora) * 1e6) / 1e6;
    const comb = Math.round(c.porHora * 1e6) / 1e6;
    setFilas((fs) =>
      fs.map((f) => (f.tipo === "maquina" && f.machine_id === id ? { ...f, tarifa: String(neto), combustibleHora: comb } : f))
    );
  }

  // --- Recargo por horas nocturnas ---
  const [nocDesde, setNocDesde] = useState("18:00");
  const [nocHasta, setNocHasta] = useState("06:00");
  const [nocTarifa, setNocTarifa] = useState("");
  const [nocHoras, setNocHoras] = useState("");
  const idsDelCliente = useMemo(() => new Set((grupo?.lineas ?? []).map((l) => l.machineId)), [grupo]);
  const nocDelPrograma = useMemo(() => {
    const ts = datos.conduces
      .filter((c) => idsDelCliente.has(c.machine_id) && c.estado === "Aprobado" && corteDe(c.fecha).clave === clave)
      .flatMap((c) => c.tramos ?? []);
    return horasNocturnas(ts, nocDesde, nocHasta);
  }, [datos.conduces, idsDelCliente, clave, nocDesde, nocHasta]);
  const lineaNoc = filas.findIndex((f) => f.tipo === "maquina" && !f.machine_id && /nocturn/i.test(f.descripcion));
  // La tarifa del recargo se sugiere con la de la última proforma de este cliente que lo tuvo.
  useEffect(() => {
    if (nocTarifa.trim() !== "") return;
    if (lineaNoc >= 0) return setNocTarifa(filas[lineaNoc].tarifa);
    const previa = facturas
      .filter((fa) => !fa.anulada && fa.client_id === clientId && fa.moneda === moneda)
      .sort((a, b) => (a.corte < b.corte ? 1 : -1))
      .flatMap((fa) => fa.lineas)
      .find((l) => l.tipo === "maquina" && !l.machine_id && /nocturn/i.test(l.descripcion) && l.tarifa != null);
    if (previa?.tarifa != null) setNocTarifa(String(previa.tarifa));
  }, [facturas, clientId, moneda, lineaNoc, filas, nocTarifa]);
  const nocHorasNum = aNumero(nocHoras) ?? nocDelPrograma;

  function ponerRecargoNocturno() {
    const t = aNumero(nocTarifa);
    if (t == null || t <= 0) return setError("Escribe el recargo por hora de las horas nocturnas.");
    if (nocHorasNum <= 0) return setError("No hay horas nocturnas. Escríbelas si las concilió el cliente.");
    setError("");
    setFilas((fs) => {
      const i = fs.findIndex((f) => f.tipo === "maquina" && !f.machine_id && /nocturn/i.test(f.descripcion));
      const nueva: Fila = {
        tipo: "maquina",
        machine_id: null,
        descripcion: "Recargo horas nocturnas",
        horasProg: nocDelPrograma,
        horas: String(nocHorasNum),
        tarifa: String(t),
        monto: "",
        paso: false,
        beneficiario: "",
        grupo: fs.find((f) => f.grupo.trim() !== "")?.grupo ?? "",
        combustibleHora: null,
      };
      return i >= 0 ? fs.map((f, j) => (j === i ? { ...f, horas: nueva.horas, tarifa: nueva.tarifa, horasProg: nocDelPrograma } : f)) : [...fs, nueva];
    });
  }

  const yaHay = nueva
    ? facturas.filter((f) => !f.anulada && f.client_id === clientId && f.corte === clave && f.moneda === moneda)
    : [];

  function cambiar(i: number, parche: Partial<Fila>) {
    setFilas((fs) => fs.map((f, j) => (j === i ? { ...f, ...parche } : f)));
  }

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!clientId) return setError("Escoge el cliente.");
    if (filas.length === 0) return setError("La factura no tiene líneas.");
    if (!fecha) return setError("Falta la fecha.");
    if (fecha < fechaMinima(hoy) || fecha > fechaMaxima(hoy))
      return setError("La fecha solo puede estar a 5 días de hoy (hacia atrás o hacia adelante).");
    if (conItbis && (itbisNum == null || itbisNum <= 0 || itbisNum > 100)) return setError("Escribe el porcentaje de ITBIS, por ejemplo 18.");
    if (conItbis && conRet && (retNum == null || retNum <= 0 || retNum > 100))
      return setError("Escribe el porcentaje de retención, por ejemplo 30.");
    if (moneda === "USD" && tasaRef.trim() !== "" && (aNumero(tasaRef) ?? 0) <= 0) return setError("La tasa del dólar no está bien escrita.");
    for (const f of filas) {
      if (f.descripcion.trim() === "") return setError("Una línea no tiene descripción.");
      if (f.tipo === "maquina" && (aNumero(f.horas) == null || aNumero(f.tarifa) == null))
        return setError(`Escribe las horas y la tarifa de ${f.descripcion}.`);
      if (f.tipo !== "maquina" && aNumero(f.monto) == null) return setError(`Escribe el monto de "${f.descripcion}".`);
      if (f.paso && f.beneficiario.trim() === "") return setError(`Di a quién se le entrega el dinero de paso de "${f.descripcion}".`);
    }
    if (total < 0) return setError("El total no puede ser negativo.");

    const lineas: LineaFactura[] = filas.map((f) => {
      const base = {
        tipo: f.tipo,
        machine_id: f.machine_id,
        descripcion: f.descripcion.trim(),
        monto: montoFila(f),
        ...(f.paso ? { paso: true, beneficiario: f.beneficiario.trim() } : {}),
        ...(f.grupo.trim() !== "" ? { grupo: f.grupo.trim() } : {}),
        ...(f.combustibleHora != null ? { combustible_hora: f.combustibleHora } : {}),
      };
      return f.tipo === "maquina"
        ? { ...base, horas_programa: f.horasProg, horas: aNumero(f.horas), tarifa: aNumero(f.tarifa) }
        : base;
    });

    setGuardando(true);
    const supabase = createClient();
    const datosFactura = {
      client_id: clientId,
      corte: clave,
      moneda,
      fecha_emision: fecha,
      lineas,
      total,
      nota: nota.trim() || null,
      itbis_pct: conItbis ? itbisNum : null,
      retencion_pct: conItbis && conRet ? retNum : null,
      proyecto: proyecto.trim() || null,
      ubicacion: ubicacion.trim() || null,
      tasa_ref: moneda === "USD" ? aNumero(tasaRef) : null,
    };
    const { error: err } = nueva
      ? await supabase.from("facturas").insert(datosFactura)
      : await supabase.from("facturas").update(datosFactura).eq("id", factura!.id);
    setGuardando(false);
    if (err) return setError(`No se pudo guardar: ${err.message}`);
    onSaved();
  }

  const cliente = clientes.find((c) => c.id === clientId);

  const bloquePaso = (f: Fila, i: number) =>
    f.tipo === "descuento" ? null : (
      <div style={{ marginTop: 8 }}>
        <div className="field">
          <label htmlFor={`f-g-${i}`}>Proyecto o fase (para agrupar en el PDF, opcional)</label>
          <input
            id={`f-g-${i}`}
            list="lista-grupos"
            value={f.grupo}
            onChange={(e) => cambiar(i, { grupo: e.target.value })}
            placeholder="Por ejemplo: Fase 1 urbanismo redes exteriores"
          />
        </div>
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input
            type="checkbox"
            checked={f.paso}
            onChange={(e) => cambiar(i, { paso: e.target.checked })}
            style={{ width: "auto" }}
          />
          Dinero de paso (se le entrega completo a otra persona, no es mi ganancia)
        </label>
        {f.paso && (
          <div className="field" style={{ marginTop: 6 }}>
            <label htmlFor={`f-b-${i}`}>Se le entrega a</label>
            <input
              id={`f-b-${i}`}
              list="lista-terceros"
              value={f.beneficiario}
              onChange={(e) => cambiar(i, { beneficiario: e.target.value })}
              placeholder="Por ejemplo: Navy, camión de transporte"
            />
          </div>
        )}
      </div>
    );

  return (
    <div className="sheet-bg" onClick={onClose}>
      <form className="sheet" onClick={(e) => e.stopPropagation()} onSubmit={guardar}>
        <h2>{nueva ? "Proforma nueva" : `Editar ${numeroFactura(factura!.numero)}`}</h2>
        {error && <div className="error">{error}</div>}

        <div className="field">
          <label htmlFor="f-cli">Cliente</label>
          <select id="f-cli" value={clientId} onChange={(e) => setClientId(e.target.value)} disabled={!nueva}>
            <option value="">Escoge el cliente</option>
            {clientes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre}
              </option>
            ))}
          </select>
        </div>

        <div className="grid2">
          <div className="field">
            <label htmlFor="f-corte">Corte</label>
            <select id="f-corte" value={clave} onChange={(e) => setClave(e.target.value)} disabled={!nueva}>
              {cortes.map((c) => (
                <option key={c.clave} value={c.clave}>
                  {c.etiqueta}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="f-mon">Moneda</label>
            <select
              id="f-mon"
              value={moneda}
              onChange={(e) => setMoneda(e.target.value as Moneda)}
              disabled={!nueva || monedasCliente.length < 2}
            >
              <option value="USD">Dólares (US$)</option>
              <option value="DOP">Pesos (RD$)</option>
            </select>
          </div>
        </div>

        <div className="field">
          <label htmlFor="f-fecha">Fecha de la factura</label>
          <input
            id="f-fecha"
            type="date"
            value={fecha}
            min={fechaMinima(hoy)}
            max={fechaMaxima(hoy)}
            onChange={(e) => setFecha(e.target.value)}
          />
          <div className="hint">Solo se puede escoger una fecha a 5 días de hoy (hacia atrás o hacia adelante).</div>
        </div>

        {nueva && clientId && corte.pendientes > 0 && (
          <div className="alerta">
            Hay {corte.pendientes} conduce(s) sin aprobar en este corte. No están contados: apruébalos en Conduces.
          </div>
        )}
        {nueva && clientId && corte.faltaPrecio && (
          <div className="alerta">
            Falta el precio del diésel y el dólar del día 25: el descuento del combustible del cliente no está en las líneas.
            Ponlos en Combustible o agrégalo a mano.
          </div>
        )}
        {nueva && clientId && !grupo && piscinas.length === 0 && (
          <div className="alerta">Este cliente no tiene horas aprobadas con acuerdo en este corte. Puedes agregar líneas a mano.</div>
        )}
        {yaHay.length > 0 && (
          <div className="aviso">
            Ya hay una proforma de este cliente para este corte: {yaHay.map((f) => numeroFactura(f.numero)).join(", ")}.
          </div>
        )}

        {filas.map((f, i) => (
          <div className="resumen" key={i}>
            {f.tipo === "maquina" ? (
              <>
                <div className="row">
                  {f.machine_id ? (
                    <b>{f.descripcion}</b>
                  ) : (
                    <input
                      aria-label="Máquina o concepto"
                      value={f.descripcion}
                      onChange={(e) => cambiar(i, { descripcion: e.target.value })}
                      placeholder="Máquina (por ejemplo: Caterpillar 306E2)"
                    />
                  )}
                  <button type="button" className="btn small" onClick={() => setFilas((fs) => fs.filter((_, j) => j !== i))}>
                    Quitar
                  </button>
                </div>
                {f.combustibleHora != null && (
                  <div className="line">Precio por hora ya sin el combustible del cliente ({fmtMonto(f.combustibleHora, moneda)} por hora).</div>
                )}
                {f.horasProg != null && (
                  <div className="line">
                    Horas en el programa: {fmtNum(f.horasProg, 2)}
                    {aNumero(f.horas) != null && Math.abs((aNumero(f.horas) ?? 0) - f.horasProg) > 0.004 && (
                      <b style={{ color: "#b45309" }}>
                        {" "}
                        · conciliadas {fmtNum(aNumero(f.horas) ?? 0, 2)} ({(aNumero(f.horas) ?? 0) - f.horasProg > 0 ? "+" : ""}
                        {fmtNum((aNumero(f.horas) ?? 0) - f.horasProg, 2)})
                      </b>
                    )}
                  </div>
                )}
                <div className="grid2" style={{ marginTop: 8 }}>
                  <div className="field">
                    <label htmlFor={`f-h-${i}`}>Horas a cobrar</label>
                    <input id={`f-h-${i}`} inputMode="decimal" value={f.horas} onChange={(e) => cambiar(i, { horas: e.target.value })} />
                  </div>
                  <div className="field">
                    <label htmlFor={`f-t-${i}`}>Tarifa por hora</label>
                    <input id={`f-t-${i}`} inputMode="decimal" value={f.tarifa} onChange={(e) => cambiar(i, { tarifa: e.target.value })} />
                  </div>
                </div>
                <div className="line">
                  Monto: <b>{fmtMonto(montoFila(f), moneda)}</b>
                </div>
                {bloquePaso(f, i)}
              </>
            ) : (
              <>
                <div className="field">
                  <label htmlFor={`f-d-${i}`}>{f.tipo === "descuento" ? "Descuento" : "Concepto"}</label>
                  <input id={`f-d-${i}`} value={f.descripcion} onChange={(e) => cambiar(i, { descripcion: e.target.value })} />
                </div>
                <div className="grid2">
                  <div className="field">
                    <label htmlFor={`f-m-${i}`}>{f.tipo === "descuento" ? "Monto a descontar" : "Monto"}</label>
                    <input id={`f-m-${i}`} inputMode="decimal" value={f.monto} onChange={(e) => cambiar(i, { monto: e.target.value })} />
                  </div>
                  <div className="field" style={{ alignSelf: "end" }}>
                    <button type="button" className="btn" onClick={() => setFilas((fs) => fs.filter((_, j) => j !== i))}>
                      Quitar
                    </button>
                  </div>
                </div>
                {bloquePaso(f, i)}
              </>
            )}
          </div>
        ))}

        <div className="actions" style={{ marginBottom: 12 }}>
          <button
            type="button"
            className="btn grow"
            onClick={() =>
              setFilas((fs) => [
                ...fs,
                { tipo: "otro", machine_id: null, descripcion: "", horasProg: null, horas: "", tarifa: "", monto: "", paso: false, beneficiario: "", grupo: "", combustibleHora: null },
              ])
            }
          >
            Agregar una línea (transporte, otro cargo)
          </button>
          <button
            type="button"
            className="btn grow"
            onClick={() =>
              setFilas((fs) => [
                ...fs,
                { tipo: "maquina", machine_id: null, descripcion: "", horasProg: null, horas: "", tarifa: "", monto: "", paso: false, beneficiario: "", grupo: fs[fs.length - 1]?.grupo ?? "", combustibleHora: null },
              ])
            }
          >
            Agregar una máquina (horas × precio)
          </button>
          {nueva && clientId && (
            <button type="button" className="btn" onClick={() => traerDelPrograma(moneda)}>
              Volver a traer del programa
            </button>
          )}
        </div>

        <datalist id="lista-grupos">
          {[...new Set(filas.map((f) => f.grupo.trim()).filter(Boolean))].map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
        <datalist id="lista-terceros">
          {nombresTerceros.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>

        {maquinasConc.length > 0 && (
          <div className="resumen">
            <b>Combustible conciliado</b>
            <div className="hint">
              Escribe los galones que concilió el cliente por máquina y toca «Aplicar»: se recalcula el descuento (o el precio por
              hora, si ya viene restado).
            </div>
            <div className="field" style={{ marginTop: 6 }}>
              <label htmlFor="f-pg">Precio del galón (RD$)</label>
              <input id="f-pg" inputMode="decimal" value={precioGalon} onChange={(e) => setPrecioGalon(e.target.value)} />
              {!precio && <div className="hint">Falta el precio del día 25 de este corte: escríbelo aquí.</div>}
            </div>
            {maquinasConc.map((m) => {
              const c = calcConc(m.id, m.horas);
              return (
                <div key={m.id} style={{ marginTop: 10, paddingTop: 8, borderTop: "1px solid var(--line)" }}>
                  <div>
                    <b>{m.nombre}</b> · {fmtNum(m.horas, 2)} h · en el programa {fmtNum(m.galProg, 1)} gal
                  </div>
                  <div className="grid2" style={{ marginTop: 6 }}>
                    <div className="field">
                      <label htmlFor={`f-gc-${m.id}`}>Galones conciliados</label>
                      <input
                        id={`f-gc-${m.id}`}
                        inputMode="decimal"
                        value={galConc[m.id] ?? ""}
                        placeholder={String(m.galProg)}
                        onChange={(e) => setGalConc((g) => ({ ...g, [m.id]: e.target.value }))}
                      />
                    </div>
                    <div className="field" style={{ alignSelf: "end" }}>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          if ((galConc[m.id] ?? "").trim() === "") setGalConc((g) => ({ ...g, [m.id]: String(m.galProg) }));
                          else aplicarConc(m.id, m.horas);
                        }}
                      >
                        {(galConc[m.id] ?? "").trim() === "" ? "Usar los del programa" : "Aplicar"}
                      </button>
                    </div>
                  </div>
                  {c && (
                    <div className="line">
                      {fmtNum(c.g, 2)} gal = {fmtMonto(c.costo, moneda)} · {fmtMonto(c.porHora, moneda)} por hora
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {filas.length > 0 && (
          <div className="resumen">
            <b>Recargo por horas nocturnas</b>
            <div className="hint">
              Horas nocturnas según los conduces del corte: <b>{fmtNum(nocDelPrograma, 2)}</b> (de {nocDesde} a {nocHasta}). Confirma con
              el cliente a partir de qué hora cuenta como noche.
            </div>
            <div className="grid2" style={{ marginTop: 6 }}>
              <div className="field">
                <label htmlFor="f-nd">La noche empieza</label>
                <input id="f-nd" type="time" value={nocDesde} onChange={(e) => setNocDesde(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="f-nh">La noche termina</label>
                <input id="f-nh" type="time" value={nocHasta} onChange={(e) => setNocHasta(e.target.value)} />
              </div>
            </div>
            <div className="grid2">
              <div className="field">
                <label htmlFor="f-nhr">Horas nocturnas a cobrar</label>
                <input id="f-nhr" inputMode="decimal" value={nocHoras} placeholder={String(nocDelPrograma)} onChange={(e) => setNocHoras(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="f-nt">Recargo por hora</label>
                <input id="f-nt" inputMode="decimal" value={nocTarifa} onChange={(e) => setNocTarifa(e.target.value)} />
              </div>
            </div>
            {aNumero(nocTarifa) != null && (
              <div className="line">
                {fmtNum(nocHorasNum, 2)} h × {fmtMonto(aNumero(nocTarifa) ?? 0, moneda)} ={" "}
                <b>{fmtMonto(redondear2(nocHorasNum * (aNumero(nocTarifa) ?? 0)), moneda)}</b>
              </div>
            )}
            <button type="button" className="btn" style={{ marginTop: 6 }} onClick={ponerRecargoNocturno}>
              {lineaNoc >= 0 ? "Actualizar la línea del recargo" : "Poner la línea del recargo"}
            </button>
          </div>
        )}

        <div className="resumen">
          <b>Impuestos</b>
          <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
            <input
              type="checkbox"
              checked={conItbis}
              onChange={(e) => {
                setConItbis(e.target.checked);
                if (!e.target.checked) setConRet(false);
              }}
              style={{ width: "auto" }}
            />
            Cobrar ITBIS
          </label>
          {conItbis && (
            <>
              <div className="field" style={{ marginTop: 6 }}>
                <label htmlFor="f-itbis">ITBIS (%)</label>
                <input id="f-itbis" inputMode="decimal" value={itbisPct} onChange={(e) => setItbisPct(e.target.value)} />
              </div>
              <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input type="checkbox" checked={conRet} onChange={(e) => setConRet(e.target.checked)} style={{ width: "auto" }} />
                El cliente retiene parte del ITBIS
              </label>
              {conRet && (
                <div className="field" style={{ marginTop: 6 }}>
                  <label htmlFor="f-ret">Retención (% del ITBIS)</label>
                  <input id="f-ret" inputMode="decimal" value={retPct} onChange={(e) => setRetPct(e.target.value)} />
                </div>
              )}
            </>
          )}
          {nueva && (
            <div className="field" style={{ marginTop: 8 }}>
              <label htmlFor="f-comb">Combustible que echó el cliente</label>
              <select id="f-comb" value={modoComb} onChange={(e) => setModoComb(e.target.value as ModoCombustible)}>
                <option value="aparte">Descuento en una línea aparte</option>
                <option value="precio">Restado del precio por hora (como Inecar)</option>
              </select>
            </div>
          )}
        </div>

        <div className="grid2">
          <div className="field">
            <label htmlFor="f-proy">Proyecto (para el PDF)</label>
            <input id="f-proy" value={proyecto} onChange={(e) => setProyecto(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="f-ubi">Ubicación (opcional)</label>
            <input id="f-ubi" value={ubicacion} onChange={(e) => setUbicacion(e.target.value)} />
          </div>
        </div>
        {moneda === "USD" && (
          <div className="field">
            <label htmlFor="f-tasa">Tasa del dólar de referencia (sale en el PDF)</label>
            <input id="f-tasa" inputMode="decimal" value={tasaRef} onChange={(e) => setTasaRef(e.target.value)} />
          </div>
        )}

        {(dg.itbis > 0 || dg.retencion > 0) && (
          <div className="line">
            Subtotal {fmtMonto(dg.subtotal, moneda)} · ITBIS {fmtMonto(dg.itbis, moneda)}
            {dg.retencion > 0 ? ` · retención −${fmtMonto(dg.retencion, moneda)}` : ""}
          </div>
        )}
        <div className="total-h" style={{ marginBottom: 10 }}>
          Total a pagar: {fmtMonto(total, moneda)}
        </div>
        {totalPaso > 0 && (
          <div className="hint" style={{ marginBottom: 10 }}>
            De este total, <b>{fmtMonto(totalPaso, moneda)}</b> es dinero de paso (se entrega a otras personas) y{" "}
            <b>{fmtMonto(redondear2(total - totalPaso), moneda)}</b> es tuyo. El cliente solo ve el total.
          </div>
        )}

        <div className="field">
          <label htmlFor="f-nota">Nota para el cliente (opcional)</label>
          <textarea id="f-nota" value={nota} onChange={(e) => setNota(e.target.value)} />
        </div>
        {cliente && <div className="hint">Se le pide el pago a {cliente.nombre}.</div>}

        <div className="actions">
          <button type="submit" className="btn primary grow" disabled={guardando}>
            {guardando ? "Guardando..." : "Guardar proforma"}
          </button>
          <button type="button" className="btn" onClick={onClose} disabled={guardando}>
            Cancelar
          </button>
        </div>
      </form>
    </div>
  );
}
