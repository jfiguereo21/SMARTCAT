"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import Nav from "@/components/Nav";
import { useSociosFondo } from "@/lib/useSociosFondo";
import { fmtMonto, hoyRD } from "@/lib/machines";
import type { PreciosCorte } from "@/lib/combustible";
import type { FondoMov } from "@/lib/fondo";
import { aFactura, aPago, estadoCobro, numeroFactura, type Factura, type PagoFactura } from "@/lib/facturas";
import { clavesDeCortes, cuentaDeCorte, type EstadoCorte, type PagoOperadorCuenta } from "@/lib/cuentas";

const rd = (n: number) => fmtMonto(n, "DOP");
const color = (n: number) => (n < 0 ? "var(--danger)" : "var(--ok)");

const COLOR_ESTADO: Record<EstadoCorte, { bg: string; fg: string }> = {
  "En curso": { bg: "#dbeafe", fg: "#1d4ed8" },
  "Sin facturar": { bg: "#e5e7eb", fg: "#4b5563" },
  "Por cobrar": { bg: "#fee2e2", fg: "#b91c1c" },
  Cobrado: { bg: "#fef3c7", fg: "#b45309" },
  Repuesto: { bg: "#dcfce7", fg: "#15803d" },
  Cerrado: { bg: "#e5e7eb", fg: "#374151" },
};

const AYUDA: Record<EstadoCorte, string> = {
  "En curso": "El corte todavía no termina.",
  "Sin facturar": "El corte terminó y no tiene proforma. Haz la proforma en Facturas.",
  "Por cobrar": "Falta que el cliente pague.",
  Cobrado: "Ya cobraste, pero falta anotar en el Fondo lo cobrado para reponer lo que el Fondo adelantó.",
  Repuesto: "Todo cobrado y repuesto al Fondo. Si ya repartiste la ganancia, puedes cerrar el corte.",
  Cerrado: "Cerrado: sus facturas, pagos y gastos ya no se pueden cambiar.",
};

function Linea({ texto, valor, fuerte, c }: { texto: string; valor: number; fuerte?: boolean; c?: string }) {
  return (
    <div className="line" style={{ display: "flex", justifyContent: "space-between", gap: 8, fontWeight: fuerte ? 700 : 400, color: c }}>
      <span>{texto}</span>
      <span>{valor < 0 ? "−" : ""}{rd(Math.abs(valor))}</span>
    </div>
  );
}

export default function CuentasPage() {
  const { socios } = useSociosFondo();
  const [facturas, setFacturas] = useState<Factura[]>([]);
  const [pagos, setPagos] = useState<PagoFactura[]>([]);
  const [movs, setMovs] = useState<FondoMov[]>([]);
  const [pagosOp, setPagosOp] = useState<PagoOperadorCuenta[]>([]);
  const [precios, setPrecios] = useState<PreciosCorte[]>([]);
  const [cerrados, setCerrados] = useState<string[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [abierto, setAbierto] = useState<string | null>(null);
  const [armado, setArmado] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const hoy = hoyRD();

  const cargar = useCallback(async () => {
    const supabase = createClient();
    const [fa, pa, mv, po, pr, ce] = await Promise.all([
      supabase.from("facturas").select("*, clients(nombre, rnc)"),
      supabase.from("facturas_pagos").select("*"),
      supabase.from("fondo_movimientos").select("*"),
      supabase.from("pagos_operador").select("fecha_pago, neto, fuera_del_fondo"),
      supabase.from("corte_precios").select("*"),
      supabase.from("cortes_cerrados").select("corte"),
    ]);
    const fallo = fa.error ?? pa.error ?? mv.error ?? po.error ?? pr.error ?? ce.error;
    if (fallo) setError(`No se pudieron cargar los datos: ${fallo.message}`);
    else {
      setError("");
      setFacturas((fa.data ?? []).map(aFactura));
      setPagos((pa.data ?? []).map(aPago));
      setMovs(((mv.data ?? []) as FondoMov[]).map((x) => ({ ...x, monto: Number(x.monto) })));
      setPagosOp(
        (po.data ?? []).map((x: { fecha_pago: string; neto: number | string; fuera_del_fondo: boolean | null }) => ({
          fecha_pago: x.fecha_pago,
          neto: Number(x.neto),
          fuera_del_fondo: Boolean(x.fuera_del_fondo),
        }))
      );
      setPrecios(
        ((pr.data ?? []) as PreciosCorte[]).map((x) => ({
          corte: x.corte,
          precio_diesel_dop: Number(x.precio_diesel_dop),
          tasa_dolar: Number(x.tasa_dolar),
        }))
      );
      setCerrados((ce.data ?? []).map((x: { corte: string }) => x.corte));
    }
    setCargando(false);
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const cuentas = useMemo(
    () =>
      clavesDeCortes({ hoy, facturas, movs, pagosOp, cerrados }).map((clave) =>
        cuentaDeCorte({ clave, hoy, facturas, pagos, movs, pagosOp, precios, cerrados })
      ),
    [hoy, facturas, pagos, movs, pagosOp, precios, cerrados]
  );
  const sel = abierto ? cuentas.find((c) => c.clave === abierto) ?? null : null;
  const nombres = socios.slice(0, 2).map((s) => s.nombre);

  async function cerrar(clave: string) {
    if (!armado) return setArmado(true);
    setOcupado(true);
    const { error: err } = await createClient().from("cortes_cerrados").insert({ corte: clave });
    setOcupado(false);
    setArmado(false);
    if (err) return setError(`No se pudo cerrar: ${err.message}`);
    cargar();
  }
  async function reabrir(clave: string) {
    if (!armado) return setArmado(true);
    setOcupado(true);
    const { error: err } = await createClient().from("cortes_cerrados").delete().eq("corte", clave);
    setOcupado(false);
    setArmado(false);
    if (err) return setError(`No se pudo reabrir: ${err.message}`);
    cargar();
  }

  return (
    <main className="wrap">
      <Nav activa="cuentas" />
      <div className="top">
        <h1>Cuentas por corte</h1>
      </div>
      <div className="hint" style={{ marginBottom: 12 }}>
        Cada corte (del 26 al 25) con lo que se facturó y cobró, sus gastos, lo que el Fondo adelantó y hay que reponer, y la ganancia
        partida entre los socios. No cuenta el ITBIS ni el dinero de paso: eso no es del negocio.
      </div>

      {error && <div className="error">{error}</div>}

      {cargando ? (
        <div className="empty">Cargando...</div>
      ) : (
        cuentas.map((c) => (
          <button className="card" key={c.clave} onClick={() => { setAbierto(c.clave); setArmado(false); }}>
            <div className="row">
              <h2>{c.etiqueta}</h2>
              <span className="pill" style={{ background: COLOR_ESTADO[c.estado].bg, color: COLOR_ESTADO[c.estado].fg }}>
                {c.estado}
              </span>
            </div>
            <div className="line">
              Facturado {rd(c.facturadoTotal)} · cobrado {rd(c.cobradoTotal)}
              {c.porCobrar > 0.5 && (
                <>
                  {" "}
                  · falta <b>{rd(c.porCobrar)}</b>
                </>
              )}
            </div>
            <div className="line">
              Gastos {rd(c.gastosTotal)}
              {c.faltaReponer > 0.5 && (
                <>
                  {" "}
                  · falta reponer al Fondo <b>{rd(c.faltaReponer)}</b>
                </>
              )}
            </div>
            <div className="line" style={{ color: color(c.gananciaTotal), fontWeight: 700 }}>
              Ganancia cuando se cobre todo: {c.gananciaTotal < 0 ? "−" : ""}
              {rd(Math.abs(c.gananciaTotal))}
            </div>
          </button>
        ))
      )}

      {sel && (
        <div className="sheet-bg" onClick={() => setAbierto(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row" style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
              <h2 style={{ margin: 0 }}>{sel.etiqueta}</h2>
              <span className="pill" style={{ background: COLOR_ESTADO[sel.estado].bg, color: COLOR_ESTADO[sel.estado].fg }}>
                {sel.estado}
              </span>
            </div>
            <div className="hint">{AYUDA[sel.estado]}</div>

            {sel.avisos.map((a) => (
              <div className="alerta" key={a} style={{ marginTop: 8 }}>
                {a}
              </div>
            ))}

            <div className="resumen" style={{ marginTop: 12 }}>
              <b>Lo que se cobra</b>
              {sel.facturas.length === 0 && <div className="line">No hay proformas en este corte.</div>}
              {sel.facturas.map((f) => {
                const e = estadoCobro(f, pagos);
                return (
                  <div className="line" key={f.id} style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <span>
                      {numeroFactura(f.numero)} · {f.clients?.nombre} · {e.estado}
                    </span>
                    <span>{fmtMonto(f.total, f.moneda)}</span>
                  </div>
                );
              })}
              <Linea texto="Facturado (con ITBIS)" valor={sel.facturadoTotal} />
              <Linea texto="Cobrado" valor={sel.cobradoTotal} />
              {sel.porCobrar > 0.5 && <Linea texto="Falta por cobrar" valor={sel.porCobrar} fuerte />}
              <Linea texto="De lo facturado, tuyo (sin ITBIS ni dinero de paso)" valor={sel.facturadoTuyo} />
              {sel.dineroDePaso > 0 && <Linea texto="Dinero de paso (se entrega a terceros)" valor={sel.dineroDePaso} />}
              <div className="hint">
                <Link href="/facturas">Facturas</Link> · <Link href="/terceros">Terceros</Link>
              </div>
            </div>

            <div className="resumen">
              <b>Gastos del corte (por su fecha)</b>
              {sel.porCategoria.length === 0 && <div className="line">No hay gastos con fecha en este corte.</div>}
              {sel.porCategoria.map((g) => (
                <Linea key={g.categoria} texto={g.categoria} valor={g.monto} />
              ))}
              <Linea texto="Total de gastos" valor={sel.gastosTotal} fuerte />
              <Linea texto="Lo pagó el Fondo" valor={sel.gastosFondo} />
              <Linea texto="Lo pagaron los socios de su bolsillo" valor={sel.gastosBolsillo} />
              <div className="hint">
                Si el transporte se lo cobras al cliente como dinero de paso, no lo anotes como gasto en el Fondo: ya está fuera de la
                ganancia.
              </div>
            </div>

            <div className="resumen">
              <b>Reponer al Fondo</b>
              <Linea texto="Lo que el Fondo adelantó en este corte" valor={sel.aReponer} />
              <Linea texto="Ya repuesto (cobros anotados en el Fondo)" valor={sel.repuesto} />
              <Linea texto="Falta reponer" valor={sel.faltaReponer} fuerte />
            </div>

            <div className="resumen">
              <b>Ganancia partida 50/50</b>
              <Linea texto="Con lo cobrado hasta hoy" valor={sel.gananciaCobrada} fuerte c={color(sel.gananciaCobrada)} />
              {nombres.length === 2 && (
                <div className="line">
                  {nombres[0]} {rd(sel.mitadCobrada)} · {nombres[1]} {rd(sel.mitadCobrada)}
                </div>
              )}
              <Linea texto="Cuando se cobre todo" valor={sel.gananciaTotal} fuerte c={color(sel.gananciaTotal)} />
              {nombres.length === 2 && (
                <div className="line">
                  {nombres[0]} {rd(sel.mitadTotal)} · {nombres[1]} {rd(sel.mitadTotal)}
                </div>
              )}
              <div className="hint">
                Ganancia = lo tuyo cobrado (sin ITBIS ni dinero de paso) − gastos del corte. El reparto a los socios lo anotas en el Fondo.
              </div>
            </div>

            <div className="actions">
              {sel.estado === "Repuesto" && (
                <button className={`btn primary grow${armado ? " armed" : ""}`} onClick={() => cerrar(sel.clave)} disabled={ocupado}>
                  {armado ? "Toca otra vez para cerrar el corte" : "Cerrar corte"}
                </button>
              )}
              {sel.cerrado && (
                <button className={`btn danger grow${armado ? " armed" : ""}`} onClick={() => reabrir(sel.clave)} disabled={ocupado}>
                  {armado ? "Toca otra vez para reabrir" : "Reabrir corte"}
                </button>
              )}
              <button className="btn" onClick={() => setAbierto(null)}>
                Cerrar ventana
              </button>
            </div>
            {sel.cerrado && <div className="hint" style={{ marginTop: 6 }}>Cerrado: no se pueden cambiar sus facturas, pagos ni gastos.</div>}
          </div>
        </div>
      )}
    </main>
  );
}
