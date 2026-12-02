"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { aNumero, fmtMonto, hoyRD, type Machine } from "@/lib/machines";
import { fmtFecha } from "@/lib/conduces";
import { subirFoto, useFotoUrl } from "@/lib/fotos";
import SelectorFondo from "@/components/SelectorFondo";
import {
  CAT_APORTE,
  CAT_REPARTO,
  CATEGORIAS_CON_SOCIO,
  CATEGORIAS_ENTRADA,
  CATEGORIAS_SALIDA,
  estadoMov,
  type FondoMov,
  type OrigenMov,
  type TipoMov,
} from "@/lib/fondo";

export type Socio = { user_id: string; nombre: string };
// Atajos para lo que más se hace: "aporte" = pongo dinero en el fondo; "bolsillo" = pagué un gasto con mi dinero;
// "gasto" = un gasto que sale de la cuenta del fondo; "reparto" = repartir ganancia a un socio.
export type Modo = "aporte" | "bolsillo" | "gasto" | "reparto";

type Props = {
  mov: FondoMov | null; // null = movimiento nuevo
  maquinas: Machine[];
  socios: Socio[];
  uid: string;
  modo?: Modo;
  inicial?: { tipo?: TipoMov; categoria?: string; machineId?: string; monto?: string; descripcion?: string }; // para abrirlo ya lleno
  onClose: () => void;
  onSaved: () => void;
};

export default function FondoEditor({ mov, maquinas, socios, uid, modo, inicial, onClose, onSaved }: Props) {
  const nuevo = mov === null;
  const nombreDe = (id: string | null) => socios.find((s) => s.user_id === id)?.nombre || "otro socio";
  const urlComp = useFotoUrl(mov?.comprobante_path);

  const atajo = mov === null ? modo : undefined;
  const [tipo, setTipo] = useState<TipoMov>(mov?.tipo ?? inicial?.tipo ?? (atajo === "aporte" ? "Entrada" : "Salida"));
  const [fecha, setFecha] = useState(mov?.fecha ?? hoyRD());
  const [monto, setMonto] = useState(mov ? String(mov.monto) : inicial?.monto ?? "");
  const [categoria, setCategoria] = useState(mov?.categoria ?? inicial?.categoria ?? (atajo === "aporte" ? CAT_APORTE : atajo === "reparto" ? CAT_REPARTO : ""));
  const [machineId, setMachineId] = useState(mov?.machine_id ?? inicial?.machineId ?? "");
  const [origen, setOrigen] = useState<OrigenMov>(mov?.origen ?? (atajo === "bolsillo" ? "Bolsillo" : "Fondo"));
  const [socioId, setSocioId] = useState(mov?.socio_id ?? (atajo === "aporte" || atajo === "bolsillo" ? uid : ""));
  const [descripcion, setDescripcion] = useState(mov?.descripcion ?? inicial?.descripcion ?? "");
  // Fondo (del socio) del que sale el dinero, o al que entra si se edita una entrada.
  const [fondoId, setFondoId] = useState(mov?.fondo_socio_id ?? (mov === null ? uid : ""));
  // Entrada nueva (no aporte): cuánto le toca a cada fondo.
  const [partes, setPartes] = useState<Record<string, string>>({});
  const [archivo, setArchivo] = useState<File | null>(null);
  const [yaPagado, setYaPagado] = useState(atajo === "aporte");
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [borrarListo, setBorrarListo] = useState(false);

  const estado = mov ? estadoMov(mov) : null;
  const soyCreador = mov ? mov.creado_por === uid : true;
  // Gasto del fondo: sin las categorías que llevan un socio (reembolso y reparto tienen su propio camino).
  const categorias =
    tipo === "Entrada"
      ? CATEGORIAS_ENTRADA
      : atajo === "gasto"
        ? CATEGORIAS_SALIDA.filter((c) => !CATEGORIAS_CON_SOCIO.includes(c))
        : CATEGORIAS_SALIDA;
  // Gasto y reparto salen del fondo y siguen el camino normal: por aprobar, por pagar, pagado.
  const flujoFondo = !atajo || atajo === "gasto" || atajo === "reparto";
  const pideSocio = origen === "Bolsillo" || CATEGORIAS_CON_SOCIO.includes(categoria);
  const mNum = aNumero(monto);
  const esAporte = tipo === "Entrada" && categoria === CAT_APORTE;
  const saleDelFondo = tipo === "Salida" && origen === "Fondo";
  const entraCobro = tipo === "Entrada" && !esAporte;
  const dividir = nuevo && entraCobro; // una entrada nueva se reparte entre los fondos
  const sumaPartes = socios.reduce((t, s) => t + (aNumero(partes[s.user_id] ?? "") ?? 0), 0);
  const faltaRepartir = mNum != null ? Math.round((mNum - sumaPartes) * 100) / 100 : 0;

  function cambiarTipo(t: TipoMov) {
    setTipo(t);
    setCategoria("");
    if (t === "Entrada") setOrigen("Fondo");
  }

  function validar(): string | null {
    if (!fecha) return "Falta la fecha.";
    if (mNum == null || mNum <= 0) return "Escribe el monto, por ejemplo 15000 o 2500.50.";
    if (!categoria) return "Escoge la categoría.";
    if (pideSocio && !socioId)
      return origen === "Bolsillo" ? "Di qué socio pagó de su bolsillo." : "Escoge el socio.";
    if (saleDelFondo && !fondoId) return "Escoge de qué fondo sale el dinero.";
    if (entraCobro && !nuevo && !fondoId) return "Escoge a qué fondo entra el dinero.";
    if (dividir && Math.abs(faltaRepartir) > 0.005)
      return faltaRepartir > 0
        ? `Falta repartir ${fmtMonto(faltaRepartir, "DOP")} entre los fondos.`
        : `Repartiste ${fmtMonto(-faltaRepartir, "DOP")} de más entre los fondos.`;
    return null;
  }

  function datosContenido() {
    return {
      fecha,
      tipo,
      categoria,
      monto: mNum,
      machine_id: machineId || null,
      origen: tipo === "Entrada" ? "Fondo" : origen,
      socio_id: pideSocio ? socioId : null,
      descripcion: descripcion.trim() || null,
      // De qué fondo es: el aporte va al fondo de quien aporta; el gasto sale del fondo escogido.
      fondo_socio_id: tipo === "Entrada" ? (esAporte ? socioId : fondoId || null) : origen === "Fondo" ? fondoId : null,
    };
  }

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const v = validar();
    if (v) return setError(v);
    // Lo que un socio paga de su bolsillo ya se pagó: hace falta el comprobante.
    const pagadoAlCrear = nuevo && (yaPagado || origen === "Bolsillo");
    if (atajo === "aporte" && !archivo) return setError("Sube la foto del depósito para que el otro socio pueda confirmarlo.");
    if (atajo === "bolsillo" && !descripcion.trim()) return setError("Escribe qué fue lo que pagaste.");
    if (atajo === "gasto" && !descripcion.trim()) return setError("Escribe en qué se gastó o a quién se le pagó.");
    if (nuevo && tipo === "Salida" && pagadoAlCrear && !archivo)
      return setError("Para registrar un gasto ya pagado sube la foto del comprobante.");

    setGuardando(true);
    try {
      const supabase = createClient();
      const ruta = archivo ? await subirFoto(archivo, uid, "fondo") : (mov?.comprobante_path ?? null);
      if (nuevo) {
        const base = datosContenido();
        const extra = { comprobante_path: ruta, ...(pagadoAlCrear ? { pagado_en: new Date().toISOString() } : {}) };
        // Una entrada de dinero se anota una vez por cada fondo que recibe una parte.
        const filas = dividir
          ? socios
              .map((s) => ({ s, parte: aNumero(partes[s.user_id] ?? "") ?? 0 }))
              .filter((x) => x.parte > 0)
              .map((x) => ({ ...base, monto: x.parte, fondo_socio_id: x.s.user_id, ...extra }))
          : [{ ...base, ...extra }];
        const { error: err } = await supabase.from("fondo_movimientos").insert(filas);
        if (err) throw new Error(err.message);
      } else {
        const { error: err } = await supabase
          .from("fondo_movimientos")
          .update({ ...datosContenido(), comprobante_path: ruta })
          .eq("id", mov.id);
        if (err) throw new Error(err.message);
      }
      onSaved();
    } catch (err) {
      setError(`No se pudo guardar: ${err instanceof Error ? err.message : String(err)}`);
      setGuardando(false);
    }
  }

  async function accion(que: "aprobar" | "rechazar" | "pagar") {
    if (!mov) return;
    setError("");
    if (que === "rechazar" && motivo.trim() === "") return setError("Escribe por qué lo rechazas.");
    if (que === "pagar" && mov.tipo === "Salida" && !archivo && !mov.comprobante_path)
      return setError("Para marcarlo pagado sube la foto del comprobante.");
    setGuardando(true);
    try {
      const supabase = createClient();
      const ahora = new Date().toISOString();
      let cambios: Record<string, unknown>;
      if (que === "aprobar") cambios = { aprobado_en: ahora };
      else if (que === "rechazar") cambios = { rechazado_en: ahora, motivo_rechazo: motivo.trim() };
      else {
        const ruta = archivo ? await subirFoto(archivo, uid, "fondo") : mov.comprobante_path;
        cambios = { pagado_en: ahora, comprobante_path: ruta };
      }
      const { error: err } = await supabase.from("fondo_movimientos").update(cambios).eq("id", mov.id);
      if (err) throw new Error(err.message);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setGuardando(false);
    }
  }

  async function borrar() {
    if (!mov) return;
    if (!borrarListo) {
      setBorrarListo(true);
      setTimeout(() => setBorrarListo(false), 5000);
      return;
    }
    setGuardando(true);
    const { error: err } = await createClient().from("fondo_movimientos").delete().eq("id", mov.id);
    if (err) {
      setGuardando(false);
      return setError(`No se pudo borrar: ${err.message}`);
    }
    onSaved();
  }

  const archivado = mov?.cierre_id != null;
  const puedeAprobar = !archivado && mov != null && !mov.aprobado_en && !mov.rechazado_en && !soyCreador;
  const puedeRechazar = puedeAprobar && !mov!.pagado_en;
  const puedePagar = !archivado && mov != null && !mov.pagado_en && !mov.rechazado_en && (!!mov.aprobado_en || !soyCreador);
  const puedeBorrar = !archivado && mov != null && soyCreador && !mov.aprobado_en && !mov.pagado_en;

  return (
    <div className="sheet-bg" onClick={onClose}>
      <form className="sheet" onClick={(e) => e.stopPropagation()} onSubmit={guardar}>
        <h2>
          {atajo === "aporte"
            ? "Puse dinero en el fondo"
            : atajo === "bolsillo"
              ? "Pagué un gasto de mi bolsillo"
              : nuevo
                ? "Movimiento del fondo"
                : `${mov.tipo} · ${estado}`}
        </h2>
        {atajo === "aporte" && (
          <div className="hint" style={{ marginBottom: 12 }}>
            Anota cuánto depositaste y sube la foto del depósito. El otro socio lo confirma y queda a tu favor.
          </div>
        )}
        {atajo === "bolsillo" && (
          <div className="hint" style={{ marginBottom: 12 }}>
            Anota lo que pagaste con tu dinero. No baja el fondo: queda anotado a tu favor para que te lo devuelvan.
          </div>
        )}
        {error && <div className="error">{error}</div>}

        {mov && (
          <div className="resumen">
            Registrado por <b>{nombreDe(mov.creado_por)}</b> el {fmtFecha(mov.created_at.slice(0, 10))}.
            {mov.aprobado_en && (
              <>
                {" "}
                Aprobado por <b>{nombreDe(mov.aprobado_por)}</b>.
              </>
            )}
            {mov.pagado_en && (
              <>
                {" "}
                Pagado el {fmtFecha(mov.pagado_en.slice(0, 10))} por <b>{nombreDe(mov.pagado_por)}</b>.
              </>
            )}
            {mov.rechazado_en && (
              <div className="aviso">
                Rechazado por {nombreDe(mov.rechazado_por)}
                {mov.motivo_rechazo ? `: ${mov.motivo_rechazo}` : ""}. Si lo corriges, vuelve a quedar por aprobar.
              </div>
            )}
          </div>
        )}

        {urlComp && (
          <a href={urlComp} target="_blank" rel="noreferrer">
            <img className="foto" src={urlComp} alt="Comprobante" />
          </a>
        )}

        <div className="grid2" style={atajo ? { gridTemplateColumns: "1fr" } : undefined}>
          {!atajo && (
          <div className="field">
            <label htmlFor="fm-tipo">Tipo</label>
            <select id="fm-tipo" value={tipo} onChange={(e) => cambiarTipo(e.target.value as TipoMov)}>
              <option value="Salida">Sale dinero</option>
              <option value="Entrada">Entra dinero</option>
            </select>
          </div>
          )}
          <div className="field">
            <label htmlFor="fm-fecha">Fecha</label>
            <input id="fm-fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
          </div>
        </div>

        <div className="grid2" style={atajo === "aporte" || atajo === "reparto" ? { gridTemplateColumns: "1fr" } : undefined}>
          <div className="field">
            <label htmlFor="fm-monto">Monto (RD$)</label>
            <input id="fm-monto" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} />
          </div>
          {atajo !== "aporte" && atajo !== "reparto" && (
          <div className="field">
            <label htmlFor="fm-cat">{atajo === "bolsillo" || atajo === "gasto" ? "¿Qué tipo de gasto?" : "Categoría"}</label>
            <select id="fm-cat" value={categoria} onChange={(e) => setCategoria(e.target.value)}>
              <option value="">Escoge</option>
              {categorias.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          )}
        </div>

        {tipo === "Salida" && !atajo && (
          <div className="field">
            <label htmlFor="fm-origen">¿De dónde sale el dinero?</label>
            <select id="fm-origen" value={origen} onChange={(e) => setOrigen(e.target.value as OrigenMov)}>
              <option value="Fondo">Del fondo de la sociedad</option>
              <option value="Bolsillo">Un socio lo pagó de su bolsillo</option>
            </select>
            {origen === "Bolsillo" && (
              <div className="hint">No baja el fondo. Queda anotado a favor de ese socio en la cuenta con socios.</div>
            )}
          </div>
        )}

        {pideSocio && (!atajo || atajo === "reparto") && (
          <div className="field">
            <label htmlFor="fm-socio">
              {origen === "Bolsillo"
                ? "Socio que pagó"
                : categoria === "Aporte de socio"
                  ? "Socio que aporta"
                  : atajo === "reparto"
                    ? "Socio que recibe la ganancia"
                    : "Socio"}
            </label>
            <select id="fm-socio" value={socioId} onChange={(e) => setSocioId(e.target.value)}>
              <option value="">Escoge</option>
              {socios.map((s) => (
                <option key={s.user_id} value={s.user_id}>
                  {s.nombre}
                </option>
              ))}
            </select>
          </div>
        )}

        {atajo === "aporte" && socioId && (
          <div className="hint" style={{ marginBottom: 12 }}>
            Este dinero entra al fondo de {nombreDe(socioId)}.
          </div>
        )}
        {saleDelFondo && <SelectorFondo id="fm-fondo" value={fondoId} onChange={setFondoId} socios={socios} />}
        {entraCobro && !nuevo && (
          <SelectorFondo id="fm-fondo" value={fondoId} onChange={setFondoId} socios={socios} etiqueta="¿A qué fondo entra?" />
        )}
        {dividir && (
          <div className="field">
            <label>¿Cuánto le toca a cada fondo?</label>
            {socios.map((s) => (
              <div className="row" key={s.user_id} style={{ gap: 8, marginTop: 6 }}>
                <span>Fondo de {s.nombre}</span>
                <input
                  aria-label={`Monto para el fondo de ${s.nombre}`}
                  inputMode="decimal"
                  placeholder="0"
                  style={{ maxWidth: 140 }}
                  value={partes[s.user_id] ?? ""}
                  onChange={(e) => setPartes((x) => ({ ...x, [s.user_id]: e.target.value }))}
                />
              </div>
            ))}
            <div className="hint">
              {mNum == null
                ? "Escribe primero el monto total."
                : Math.abs(faltaRepartir) <= 0.005
                  ? "Todo repartido."
                  : faltaRepartir > 0
                    ? `Falta repartir ${fmtMonto(faltaRepartir, "DOP")}.`
                    : `Repartiste ${fmtMonto(-faltaRepartir, "DOP")} de más.`}
            </div>
          </div>
        )}

        <div className="field">
          <label htmlFor="fm-maq">Máquina</label>
          <select id="fm-maq" value={machineId} onChange={(e) => setMachineId(e.target.value)}>
            <option value="">General (no es de una máquina)</option>
            {maquinas.map((m) => (
              <option key={m.id} value={m.id}>
                {m.nombre}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="fm-desc">{atajo === "bolsillo" ? "¿Qué pagaste?" : atajo === "gasto" ? "¿En qué se gastó o a quién se le pagó?" : "Descripción"}</label>
          <input id="fm-desc" value={descripcion} onChange={(e) => setDescripcion(e.target.value)} />
          <div className="hint">Por ejemplo: filtro de aceite, o a quién se le pagó.</div>
        </div>

        <div className="field">
          <label htmlFor="fm-file">
            {tipo === "Entrada" ? "Comprobante del depósito" : "Comprobante del pago"} (foto o captura)
          </label>
          <input id="fm-file" type="file" accept="image/*" onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} />
          {mov?.comprobante_path && !archivo && <div className="hint">Ya tiene un comprobante. Si subes otro, lo reemplaza.</div>}
        </div>

        {nuevo && origen === "Fondo" && flujoFondo && (
          <label style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12 }}>
            <input type="checkbox" checked={yaPagado} onChange={(e) => setYaPagado(e.target.checked)} />
            <span>Ya está {tipo === "Entrada" ? "depositado" : "pagado"}</span>
          </label>
        )}
        {nuevo && !yaPagado && origen === "Fondo" && flujoFondo && (
          <div className="hint" style={{ marginTop: -6, marginBottom: 12 }}>
            Si no, queda por aprobar: el otro socio lo aprueba y luego se paga con su comprobante.
          </div>
        )}

        {mov && !mov.rechazado_en && !mov.aprobado_en && !soyCreador && (
          <div className="field">
            <label htmlFor="fm-motivo">Si lo rechazas, ¿por qué?</label>
            <input id="fm-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          </div>
        )}

        {archivado && (
          <div className="aviso" style={{ marginBottom: 8 }}>
            Este movimiento ya está archivado en un cierre de cuenta. Solo se puede mirar.
          </div>
        )}
        <div className="actions">
          {puedeAprobar && (
            <button type="button" className="btn primary grow" disabled={guardando} onClick={() => accion("aprobar")}>
              Aprobar
            </button>
          )}
          {puedeRechazar && (
            <button type="button" className="btn danger" disabled={guardando} onClick={() => accion("rechazar")}>
              Rechazar
            </button>
          )}
          {puedePagar && (
            <button type="button" className="btn primary grow" disabled={guardando} onClick={() => accion("pagar")}>
              {mov.tipo === "Entrada" ? "Marcar depositado" : "Marcar pagado"}
            </button>
          )}
          {!archivado && (
          <button type="submit" className={nuevo ? "btn primary grow" : "btn"} disabled={guardando}>
            {guardando ? "Guardando..." : nuevo ? "Guardar" : "Guardar cambios"}
          </button>
          )}
          <button type="button" className="btn" onClick={onClose} disabled={guardando}>
            Cancelar
          </button>
          {puedeBorrar && (
            <button type="button" className={`btn danger${borrarListo ? " armed" : ""}`} onClick={borrar} disabled={guardando}>
              {borrarListo ? "Toca otra vez para borrar" : "Borrar"}
            </button>
          )}
        </div>
        {mov && (puedeAprobar || puedePagar) && (
          <div className="hint">
            Para cambiar algo, guarda el cambio primero; después el otro socio lo aprueba. Monto actual:{" "}
            {fmtMonto(mov.monto, "DOP")}.
          </div>
        )}
      </form>
    </div>
  );
}
