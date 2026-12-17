"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import Nav from "@/components/Nav";
import PagoTerceroEditor from "@/components/PagoTerceroEditor";
import { BotonVoucher } from "@/components/VoucherPago";
import { useSociosFondo } from "@/lib/useSociosFondo";
import { fmtMonto } from "@/lib/machines";
import { fmtFecha } from "@/lib/conduces";
import { aFactura, aPagoTercero, cuentasTerceros, claveTercero, numeroFactura, type DebeMaquina, type Factura, type PagoTercero } from "@/lib/facturas";
import { corteDe } from "@/lib/conduces";
import { pagoDuenos, type CargaCorte, type ConduceCorte } from "@/lib/corte";
import type { PreciosCorte } from "@/lib/combustible";
import type { Machine } from "@/lib/machines";

export default function TercerosPage() {
  const { socios, uid } = useSociosFondo();
  const [facturas, setFacturas] = useState<Factura[]>([]);
  const [pagos, setPagos] = useState<PagoTercero[]>([]);
  const [debenMaquinas, setDebenMaquinas] = useState<DebeMaquina[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [abierta, setAbierta] = useState<string | null>(null);
  const [pagando, setPagando] = useState<{ nombre: string; falta: number } | null>(null);
  const [borrarId, setBorrarId] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const cargar = useCallback(async () => {
    const supabase = createClient();
    const [fa, pt, ma, co, fu, pr] = await Promise.all([
      supabase.from("facturas").select("*, clients(nombre, rnc)").eq("anulada", false),
      supabase.from("pagos_terceros").select("*").order("fecha"),
      supabase.from("machines").select("*").eq("propiedad", "Subcontratada"),
      supabase.from("conduces").select("machine_id, fecha, horas_cobrables, estado, parte_id"),
      supabase.from("fuel_logs").select("machine_id, fecha, galones, origen, estado, monto, moneda"),
      supabase.from("corte_precios").select("*"),
    ]);
    const fallo = fa.error ?? pt.error ?? ma.error ?? co.error ?? fu.error ?? pr.error;
    if (fallo) setError(`No se pudieron cargar los datos: ${fallo.message}`);
    else {
      setError("");
      setFacturas((fa.data ?? []).map(aFactura));
      setPagos((pt.data ?? []).map(aPagoTercero));

      // Dueños de máquinas subcontratadas: lo que se les debe sale solo de las horas aprobadas de cada corte.
      const maquinas = ((ma.data ?? []) as Machine[]).map((m) => ({
        ...m,
        pago_dueno: m.pago_dueno == null ? null : Number(m.pago_dueno),
      }));
      const conduces: ConduceCorte[] = (co.data ?? []).map((x) => ({ ...x, horas_cobrables: Number(x.horas_cobrables) }));
      const cargas: CargaCorte[] = (fu.data ?? []).map((x) => ({
        ...x,
        galones: Number(x.galones),
        monto: x.monto == null ? null : Number(x.monto),
      }));
      const precios = ((pr.data ?? []) as PreciosCorte[]).map((x) => ({
        corte: x.corte,
        precio_diesel_dop: Number(x.precio_diesel_dop),
        tasa_dolar: Number(x.tasa_dolar),
      }));
      const idsMaq = new Set(maquinas.map((m) => m.id));
      const claves = [...new Set(conduces.filter((c) => idsMaq.has(c.machine_id)).map((c) => corteDe(c.fecha).clave))].sort();
      const lista: DebeMaquina[] = [];
      for (const clave of claves) {
        const precio = precios.find((p) => p.corte === clave) ?? null;
        for (const d of pagoDuenos(clave, maquinas, conduces, cargas, precio)) {
          if (!d.dueno?.trim()) continue;
          const partes = [`${d.horas} h × ${fmtMonto(d.pagoHora, "DOP")}`];
          if (d.descuentaCombustible && d.descuento != null && d.descuento > 0) {
            partes.push(`menos combustible ${fmtMonto(d.descuento, "DOP")}`);
          }
          lista.push({
            nombre: d.dueno,
            descripcion: `${d.maquina} · corte ${clave.split("-").reverse().join("/")} · ${partes.join(" ")}`,
            monto: d.neto,
          });
        }
      }
      setDebenMaquinas(lista);
    }
    setCargando(false);
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const cuentas = useMemo(() => cuentasTerceros(facturas, pagos, debenMaquinas), [facturas, pagos, debenMaquinas]);
  const pendiente = cuentas.reduce((t, c) => t + Math.max(0, c.falta), 0);
  const nombres = cuentas.map((c) => c.nombre);
  const sel = abierta ? cuentas.find((c) => claveTercero(c.nombre) === abierta) ?? null : null;
  const nombreSocio = (id: string | null) => socios.find((s) => s.user_id === id)?.nombre ?? "otro socio";

  async function borrarPago(p: PagoTercero) {
    if (borrarId !== p.id) return setBorrarId(p.id);
    setOcupado(true);
    const { error: err } = await createClient().from("pagos_terceros").delete().eq("id", p.id);
    setOcupado(false);
    setBorrarId(null);
    if (err) return setError(`No se pudo borrar el pago: ${err.message}`);
    cargar();
  }

  return (
    <main className="wrap">
      <Nav activa="terceros" />
      <div className="top">
        <h1>Terceros</h1>
        <button className="btn primary" onClick={() => setPagando({ nombre: "", falta: 0 })} disabled={!uid}>
          Anotar pago
        </button>
      </div>
      <div className="hint" style={{ marginBottom: 12 }}>
        Dinero de paso: lo que el cliente paga y se le entrega completo a otra persona (el dueño de una máquina, el camión de
        transporte). No es ganancia ni entra al Fondo. Se marca en la proforma.
      </div>

      {error && <div className="error">{error}</div>}

      <div className="totales dos">
        <div className="total">
          <div className="total-n">Falta por pagar a terceros</div>
          <div className="total-h">{fmtMonto(pendiente, "DOP")}</div>
        </div>
      </div>

      {cargando ? (
        <div className="empty">Cargando...</div>
      ) : cuentas.length === 0 ? (
        <div className="empty">
          Todavía no hay dinero de paso. En una proforma, marca una línea como «Dinero de paso» y aquí aparece la cuenta.
        </div>
      ) : (
        cuentas.map((c) => (
          <button className="card" key={claveTercero(c.nombre)} onClick={() => setAbierta(claveTercero(c.nombre))}>
            <div className="row">
              <h2>{c.nombre}</h2>
              <span
                className="pill"
                style={
                  c.falta > 0.004
                    ? { background: "#fef3c7", color: "#b45309" }
                    : { background: "#dcfce7", color: "#15803d" }
                }
              >
                {c.falta > 0.004 ? "Falta pagar" : c.falta < -0.004 ? "Pagado de más" : "Al día"}
              </span>
            </div>
            <div className="line">
              Se le debe {fmtMonto(c.debes, "DOP")} · pagado {fmtMonto(c.pagado, "DOP")}
              {c.falta > 0.004 && (
                <>
                  {" "}
                  · falta <b>{fmtMonto(c.falta, "DOP")}</b>
                </>
              )}
            </div>
          </button>
        ))
      )}

      {sel && (
        <div className="sheet-bg" onClick={() => setAbierta(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <h2>{sel.nombre}</h2>
            <div className="resumen">
              <b>Lo que se le debe (proformas y horas de su máquina)</b>
              {sel.lineas.length === 0 && <div className="line">Todavía no hay nada que se le deba a esta persona.</div>}
              {sel.lineas.map((l, i) => (
                <div key={i} style={{ marginTop: 8 }}>
                  <div>{l.descripcion}</div>
                  <div className="line">
                    {l.factura ? `${numeroFactura(l.factura.numero)} · ${l.factura.clients?.nombre ?? ""} · ` : ""}
                    <b>{fmtMonto(l.monto, "DOP")}</b>
                  </div>
                </div>
              ))}
              {sel.sinPrecio && (
                <div className="aviso" style={{ marginTop: 8 }}>
                  Falta el precio del combustible del día 25 de algún corte, así que esa parte no está sumada todavía.
                </div>
              )}
              {sel.otraMoneda && (
                <div className="aviso" style={{ marginTop: 8 }}>
                  Hay líneas de paso en dólares: no se suman aquí. Esta cuenta solo cuenta pesos.
                </div>
              )}
              <div className="total-h" style={{ marginTop: 10, fontSize: 20 }}>
                Total: {fmtMonto(sel.debes, "DOP")}
              </div>
            </div>

            <div className="resumen">
              <b>Pagos que le has hecho</b>
              {sel.pagos.length === 0 && <div className="line">Todavía no le has pagado.</div>}
              {sel.pagos.map((p) => (
                <div key={p.id} style={{ marginTop: 10, paddingTop: 8, borderTop: "1px solid var(--line)" }}>
                  <div>
                    {fmtFecha(p.fecha)} · <b>{fmtMonto(p.monto, "DOP")}</b>
                  </div>
                  <div className="line">
                    Pagó {nombreSocio(p.pagado_por)}
                    {p.nota ? ` · ${p.nota}` : ""}
                  </div>
                  <div className="actions" style={{ marginTop: 6 }}>
                    {p.comprobante_path && <BotonVoucher path={p.comprobante_path} />}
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
                Pagado {fmtMonto(sel.pagado, "DOP")}
                {sel.falta > 0.004 && ` · falta ${fmtMonto(sel.falta, "DOP")}`}
                {sel.falta < -0.004 && ` · pagado de más ${fmtMonto(-sel.falta, "DOP")}`}
              </div>
            </div>

            <div className="actions">
              <button className="btn primary grow" onClick={() => setPagando({ nombre: sel.nombre, falta: Math.max(0, sel.falta) })}>
                Anotar pago
              </button>
              <button className="btn" onClick={() => setAbierta(null)}>
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {pagando && uid && (
        <PagoTerceroEditor
          nombres={nombres}
          inicial={pagando.nombre}
          falta={pagando.falta}
          socios={socios}
          uid={uid}
          onClose={() => setPagando(null)}
          onSaved={() => {
            setPagando(null);
            cargar();
          }}
        />
      )}
    </main>
  );
}
