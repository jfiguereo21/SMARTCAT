"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import Nav from "@/components/Nav";
import FacturaEditor, { type DatosCorte } from "@/components/FacturaEditor";
import PagoFacturaEditor from "@/components/PagoFacturaEditor";
import FondoEditor from "@/components/FondoEditor";
import { BotonVoucher } from "@/components/VoucherPago";
import { useSociosFondo } from "@/lib/useSociosFondo";
import { fmtMonto, fmtNum, type Acuerdo, type Machine, type Moneda } from "@/lib/machines";
import { corteDe, fmtFecha, type Cliente } from "@/lib/conduces";
import type { CargaCorte, ConduceCorte } from "@/lib/corte";
import { redondear2, type PreciosCorte } from "@/lib/combustible";
import { aParte, aTrabajo } from "@/lib/trabajos";
import { construirPdfFactura } from "@/lib/facturaPdf";
import { aFactura, aPago, desglose, estadoCobro, numeroFactura, partesFactura, type EstadoCobro, type Factura, type PagoFactura } from "@/lib/facturas";

const COLOR: Record<EstadoCobro, { bg: string; fg: string }> = {
  "Sin pagos": { bg: "#fee2e2", fg: "#b91c1c" },
  "Pago parcial": { bg: "#fef3c7", fg: "#b45309" },
  Pagada: { bg: "#dcfce7", fg: "#15803d" },
  Anulada: { bg: "#e5e7eb", fg: "#4b5563" },
};

export default function FacturasPage() {
  const { socios, uid } = useSociosFondo();
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [facturas, setFacturas] = useState<Factura[]>([]);
  const [pagos, setPagos] = useState<PagoFactura[]>([]);
  const [datos, setDatos] = useState<DatosCorte | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [ver, setVer] = useState<"cobrar" | "todas">("cobrar");
  const [abierta, setAbierta] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ factura: Factura | null } | null>(null);
  const [pagando, setPagando] = useState<Factura | null>(null);
  const [alFondo, setAlFondo] = useState<{ pago: PagoFactura; factura: Factura } | null>(null);
  const [ncf, setNcf] = useState("");
  const [ncfFecha, setNcfFecha] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [borrarId, setBorrarId] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    const supabase = createClient();
    const [cl, fa, pa, m, c, f, a, p, tj, pt] = await Promise.all([
      supabase.from("clients").select("id, nombre, rnc").order("nombre"),
      supabase.from("facturas").select("*, clients(nombre, rnc)").order("numero", { ascending: false }),
      supabase.from("facturas_pagos").select("*").order("fecha"),
      supabase.from("machines").select("*").order("nombre"),
      supabase.from("conduces").select("machine_id, fecha, horas_cobrables, estado, parte_id, tramos").neq("estado", "Rechazado"),
      supabase.from("fuel_logs").select("machine_id, fecha, galones, origen, estado, monto, moneda"),
      supabase.from("acuerdos").select("*, machines(nombre), clients(nombre)"),
      supabase.from("corte_precios").select("*"),
      supabase.from("trabajos").select("*"),
      supabase.from("trabajo_partes").select("*").order("orden"),
    ]);
    const fallo = cl.error ?? fa.error ?? pa.error ?? m.error ?? c.error ?? f.error ?? a.error ?? p.error ?? tj.error ?? pt.error;
    if (fallo) setError(`No se pudieron cargar los datos: ${fallo.message}`);
    else {
      setError("");
      setClientes((cl.data ?? []) as Cliente[]);
      setFacturas((fa.data ?? []).map(aFactura));
      setPagos((pa.data ?? []).map(aPago));
      setDatos({
        maquinas: (m.data ?? []) as Machine[],
        conduces: ((c.data ?? []) as ConduceCorte[]).map((x) => ({ ...x, horas_cobrables: Number(x.horas_cobrables) })),
        cargas: ((f.data ?? []) as CargaCorte[]).map((x) => ({
          ...x,
          galones: Number(x.galones),
          monto: x.monto == null ? null : Number(x.monto),
        })),
        acuerdos: ((a.data ?? []) as Acuerdo[]).map((x) => ({ ...x, tarifa: Number(x.tarifa) })),
        precios: ((p.data ?? []) as PreciosCorte[]).map((x) => ({
          corte: x.corte,
          precio_diesel_dop: Number(x.precio_diesel_dop),
          tasa_dolar: Number(x.tasa_dolar),
        })),
        trabajos: (tj.data ?? []).map(aTrabajo),
        partes: (pt.data ?? []).map(aParte),
      });
    }
    setCargando(false);
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const filas = useMemo(
    () =>
      facturas.map((f) => ({ f, ...estadoCobro(f, pagos) })).sort((a, b) => (a.f.corte !== b.f.corte ? (a.f.corte < b.f.corte ? 1 : -1) : b.f.numero - a.f.numero)),
    [facturas, pagos]
  );
  const visibles = filas.filter((x) => (ver === "todas" ? true : x.estado === "Sin pagos" || x.estado === "Pago parcial"));
  const porCobrar = useMemo(() => {
    const t: Record<Moneda, number> = { USD: 0, DOP: 0 };
    for (const x of filas) if (x.estado === "Sin pagos" || x.estado === "Pago parcial") t[x.f.moneda] += x.falta;
    return t;
  }, [filas]);

  const sel = abierta ? filas.find((x) => x.f.id === abierta) ?? null : null;
  const nombreSocio = (id: string | null) => socios.find((s) => s.user_id === id)?.nombre ?? "otro socio";

  function abrir(id: string) {
    const x = filas.find((y) => y.f.id === id);
    setAbierta(id);
    setNcf(x?.f.ncf ?? "");
    setNcfFecha(x?.f.ncf_fecha ?? "");
    setBorrarId(null);
  }

  async function descargarPdf(f: Factura) {
    setOcupado(true);
    try {
      const blob = await construirPdfFactura(f);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `Proforma ${numeroFactura(f.numero)} ${f.clients?.nombre ?? ""}.pdf`.replace(/\s+/g, " ");
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(`No se pudo armar el PDF: ${e instanceof Error ? e.message : String(e)}`);
    }
    setOcupado(false);
  }

  async function guardarNcf(f: Factura) {
    setOcupado(true);
    const { error: err } = await createClient()
      .from("facturas")
      .update({ ncf: ncf.trim() || null, ncf_fecha: ncfFecha || null })
      .eq("id", f.id);
    setOcupado(false);
    if (err) return setError(`No se pudo guardar: ${err.message}`);
    cargar();
  }

  async function anular(f: Factura) {
    setOcupado(true);
    const { error: err } = await createClient().from("facturas").update({ anulada: true }).eq("id", f.id);
    setOcupado(false);
    if (err) return setError(`No se pudo anular: ${err.message}`);
    setAbierta(null);
    cargar();
  }

  async function borrarPago(p: PagoFactura) {
    if (borrarId !== p.id) return setBorrarId(p.id);
    setOcupado(true);
    const { error: err } = await createClient().from("facturas_pagos").delete().eq("id", p.id);
    setOcupado(false);
    setBorrarId(null);
    if (err) return setError(`No se pudo borrar el pago: ${err.message}`);
    cargar();
  }

  // Pesos de un pago, para anotarlo en el Fondo: lo que se recibió en pesos o, si la factura es en dólares, a la tasa del corte.
  function pesosDe(p: PagoFactura, f: Factura): string {
    if (f.moneda === "DOP") return String(p.monto);
    if (p.monto_rd) return String(p.monto_rd);
    const tasa = datos?.precios.find((x) => x.corte === f.corte)?.tasa_dolar;
    return tasa ? String(redondear2(p.monto * tasa)) : "";
  }

  return (
    <main className="wrap">
      <Nav activa="facturas" />
      <div className="top">
        <h1>Facturas</h1>
        <button className="btn primary" onClick={() => setEditor({ factura: null })} disabled={!datos}>
          Proforma nueva
        </button>
      </div>

      {error && <div className="error">{error}</div>}

      <div className="totales dos">
        <div className="total">
          <div className="total-n">Por cobrar (dólares)</div>
          <div className="total-h">{fmtMonto(porCobrar.USD, "USD")}</div>
        </div>
        <div className="total">
          <div className="total-n">Por cobrar (pesos)</div>
          <div className="total-h">{fmtMonto(porCobrar.DOP, "DOP")}</div>
        </div>
      </div>

      <div className="actions" style={{ marginBottom: 12 }}>
        <button className={`btn grow${ver === "cobrar" ? " primary" : ""}`} onClick={() => setVer("cobrar")}>
          Por cobrar
        </button>
        <button className={`btn grow${ver === "todas" ? " primary" : ""}`} onClick={() => setVer("todas")}>
          Todas
        </button>
      </div>

      {cargando ? (
        <div className="empty">Cargando...</div>
      ) : visibles.length === 0 ? (
        <div className="empty">
          {ver === "cobrar" ? "No hay facturas por cobrar." : "Todavía no hay facturas."} Toca «Proforma nueva» para armar una.
        </div>
      ) : (
        visibles.map(({ f, cobrado, falta, estado }) => (
          <button className="card" key={f.id} onClick={() => abrir(f.id)}>
            <div className="row">
              <div>
                <h2>
                  {numeroFactura(f.numero)} · {f.clients?.nombre ?? "Cliente"}
                </h2>
                <div className="line">Corte {corteDe(f.corte).etiqueta}</div>
              </div>
              <span className="pill" style={{ background: COLOR[estado].bg, color: COLOR[estado].fg }}>
                {estado}
              </span>
            </div>
            <div className="line">
              Total <b>{fmtMonto(f.total, f.moneda)}</b> · cobrado {fmtMonto(cobrado, f.moneda)}
              {estado !== "Anulada" && falta > 0.004 && (
                <>
                  {" "}
                  · falta <b>{fmtMonto(falta, f.moneda)}</b>
                </>
              )}
            </div>
          </button>
        ))
      )}

      {sel && (
        <div className="sheet-bg" onClick={() => setAbierta(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row" style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
              <h2 style={{ margin: 0 }}>
                {numeroFactura(sel.f.numero)} · {sel.f.clients?.nombre}
              </h2>
              <span className="pill" style={{ background: COLOR[sel.estado].bg, color: COLOR[sel.estado].fg }}>
                {sel.estado}
              </span>
            </div>
            <div className="line">
              Corte {corteDe(sel.f.corte).etiqueta} · emitida el {fmtFecha(sel.f.fecha_emision)}
            </div>

            <div className="resumen" style={{ marginTop: 12 }}>
              {sel.f.lineas.map((l, i) => (
                <div key={i} style={{ marginBottom: 8 }}>
                  {l.grupo && <div className="line">{l.grupo}</div>}
                  <b>{l.descripcion}</b>
                  {l.combustible_hora != null && (
                    <div className="line">Combustible del cliente ya restado: {fmtMonto(l.combustible_hora, sel.f.moneda)} por hora</div>
                  )}
                  {l.paso && <div className="line" style={{ color: "#b45309" }}>De paso: se le entrega a {l.beneficiario}</div>}
                  <div className="line">
                    {l.tipo === "maquina" ? (
                      <>
                        {fmtNum(l.horas ?? 0, 2)} h × {fmtMonto(l.tarifa ?? 0, sel.f.moneda)} = {fmtMonto(l.monto, sel.f.moneda)}
                        {l.horas_programa != null && Math.abs((l.horas ?? 0) - l.horas_programa) > 0.004 && (
                          <> · el programa tiene {fmtNum(l.horas_programa, 2)} h</>
                        )}
                      </>
                    ) : (
                      fmtMonto(l.monto, sel.f.moneda)
                    )}
                  </div>
                </div>
              ))}
              {(sel.f.itbis_pct != null || sel.f.retencion_pct != null) &&
                (() => {
                  const d = desglose(sel.f.lineas, sel.f.itbis_pct, sel.f.retencion_pct);
                  return (
                    <div className="line">
                      Subtotal {fmtMonto(d.subtotal, sel.f.moneda)} · ITBIS {sel.f.itbis_pct}% {fmtMonto(d.itbis, sel.f.moneda)}
                      {d.retencion > 0 ? ` · retención ${sel.f.retencion_pct}% del ITBIS −${fmtMonto(d.retencion, sel.f.moneda)}` : ""}
                    </div>
                  );
                })()}
              <div className="total-h">Total: {fmtMonto(sel.f.total, sel.f.moneda)}</div>
              {partesFactura(sel.f).paso > 0 && (
                <div className="line">
                  Tuyo <b>{fmtMonto(partesFactura(sel.f).tuyo, sel.f.moneda)}</b> · de paso{" "}
                  <b>{fmtMonto(partesFactura(sel.f).paso, sel.f.moneda)}</b> (míralo en Terceros). Al anotar el cobro en el Fondo, pon solo lo
                  tuyo.
                </div>
              )}
              {sel.f.nota && <div className="line">{sel.f.nota}</div>}
            </div>

            <div className="resumen">
              <b>Pagos</b>
              {pagos.filter((p) => p.factura_id === sel.f.id).length === 0 && <div className="line">Todavía no hay pagos.</div>}
              {pagos
                .filter((p) => p.factura_id === sel.f.id)
                .map((p) => (
                  <div key={p.id} style={{ marginTop: 10, paddingTop: 8, borderTop: "1px solid var(--line)" }}>
                    <div>
                      {fmtFecha(p.fecha)} · <b>{fmtMonto(p.monto, sel.f.moneda)}</b>
                      {p.monto_rd ? ` (recibiste ${fmtMonto(p.monto_rd, "DOP")})` : ""}
                    </div>
                    <div className="line">
                      Lo recibió {nombreSocio(p.recibido_por)}
                      {p.nota ? ` · ${p.nota}` : ""}
                    </div>
                    <div className="actions" style={{ marginTop: 6 }}>
                      {p.comprobante_path && <BotonVoucher path={p.comprobante_path} />}
                      {p.en_fondo ? (
                        <span className="pill disp">Anotado en el Fondo</span>
                      ) : (
                        <button className="btn small" onClick={() => setAlFondo({ pago: p, factura: sel.f })}>
                          Anotar en el Fondo
                        </button>
                      )}
                      <button
                        className={`btn small danger${borrarId === p.id ? " armed" : ""}`}
                        onClick={() => borrarPago(p)}
                        disabled={ocupado}
                      >
                        {borrarId === p.id ? "Toca otra vez para borrar" : "Borrar"}
                      </button>
                    </div>
                  </div>
                ))}
              <div className="total-h" style={{ marginTop: 10, fontSize: 20 }}>
                Cobrado {fmtMonto(sel.cobrado, sel.f.moneda)}
                {sel.falta > 0.004 && sel.estado !== "Anulada" ? ` · falta ${fmtMonto(sel.falta, sel.f.moneda)}` : ""}
                {sel.falta < -0.004 && ` · pagaron ${fmtMonto(-sel.falta, sel.f.moneda)} de más`}
              </div>
            </div>

            {sel.estado !== "Anulada" && (
              <div className="resumen">
                <b>Factura fiscal (comprobante)</b>
                <div className="hint">Se emite fuera del programa cuando el cliente paga. Aquí solo anotas su número.</div>
                <div className="grid2" style={{ marginTop: 6 }}>
                  <div className="field">
                    <label htmlFor="n-ncf">Número (NCF)</label>
                    <input id="n-ncf" value={ncf} onChange={(e) => setNcf(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="n-fecha">Fecha</label>
                    <input id="n-fecha" type="date" value={ncfFecha} onChange={(e) => setNcfFecha(e.target.value)} />
                  </div>
                </div>
                <button
                  className="btn small"
                  onClick={() => guardarNcf(sel.f)}
                  disabled={ocupado || (ncf === (sel.f.ncf ?? "") && ncfFecha === (sel.f.ncf_fecha ?? ""))}
                >
                  Guardar número
                </button>
              </div>
            )}

            <div className="actions">
              {sel.estado !== "Anulada" && (
                <button className="btn primary grow" onClick={() => setPagando(sel.f)}>
                  Anotar pago
                </button>
              )}
              <button className="btn grow" onClick={() => descargarPdf(sel.f)} disabled={ocupado}>
                {ocupado ? "Armando..." : "Bajar PDF"}
              </button>
            </div>
            <div className="actions" style={{ marginTop: 8 }}>
              {sel.estado !== "Anulada" && (
                <button className="btn grow" onClick={() => setEditor({ factura: sel.f })}>
                  Editar
                </button>
              )}
              {sel.estado === "Sin pagos" && (
                <button className="btn danger" onClick={() => anular(sel.f)} disabled={ocupado}>
                  Anular
                </button>
              )}
              <button className="btn" onClick={() => setAbierta(null)}>
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {editor && datos && (
        <FacturaEditor
          factura={editor.factura}
          clientes={clientes}
          facturas={facturas}
          datos={datos}
          onClose={() => setEditor(null)}
          onSaved={() => {
            setEditor(null);
            cargar();
          }}
        />
      )}

      {pagando && uid && (
        <PagoFacturaEditor
          factura={pagando}
          falta={Math.max(0, estadoCobro(pagando, pagos).falta)}
          socios={socios}
          uid={uid}
          onClose={() => setPagando(null)}
          onSaved={() => {
            setPagando(null);
            cargar();
          }}
        />
      )}

      {alFondo && datos && uid && (
        <FondoEditor
          mov={null}
          maquinas={datos.maquinas}
          socios={socios}
          uid={uid}
          inicial={{
            tipo: "Entrada",
            categoria: "Cobro de cliente",
            monto: pesosDe(alFondo.pago, alFondo.factura),
            descripcion: `Cobro ${numeroFactura(alFondo.factura.numero)} · ${alFondo.factura.clients?.nombre ?? ""}`,
          }}
          onClose={() => setAlFondo(null)}
          onSaved={async () => {
            const { pago } = alFondo;
            setAlFondo(null);
            await createClient().from("facturas_pagos").update({ en_fondo: true }).eq("id", pago.id);
            cargar();
          }}
        />
      )}
    </main>
  );
}
