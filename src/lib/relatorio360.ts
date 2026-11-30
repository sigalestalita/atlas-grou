import jsPDF from "jspdf";
import type { Evaluatee, Round360 } from "@/lib/use360";

/**
 * Relatório individual da avaliação 360, o PDF que vai para a pessoa avaliada.
 *
 * Capa com a identidade do Atlas, resultado em números (pares, autoavaliação,
 * diferença e média do grupo), a posição na escala, como os pares distribuíram
 * as notas, uma leitura escrita desses números, as forças e as oportunidades
 * (como a pessoa se vê ao lado de como os pares a veem) e os próximos passos
 * com um PDI para preencher na devolutiva.
 *
 * Os comentários dos pares saem sempre sem o nome de quem escreveu, mesmo numa
 * rodada identificada. As regras de leitura ficam em funções puras, testadas
 * em relatorio360.test.ts; o desenho fica em montarRelatorio360.
 */

// ── Regras de leitura ───────────────────────────────────────────────────────

export interface Escala { min: number; max: number; labels: string[] }

const numero = (v: number, casas = 2) =>
  v.toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });

export const primeiroNome = (nome: string) => nome.trim().split(/\s+/)[0] ?? nome;

/** Troca {avaliado}, {avaliada} e {nome} da pergunta pelo primeiro nome. */
export function personalizar(pergunta: string, nome: string): string {
  return pergunta.replace(/\{\s*(avaliad[oa]|nome|pessoa)\s*\}/gi, primeiroNome(nome)).replace(/\s+/g, " ").trim();
}

/** Rótulo da escala para uma nota (arredondada para o ponto mais próximo). */
export function rotuloDaEscala(valor: number | null, escala: Escala): string | null {
  if (valor == null || !escala.labels.length) return null;
  const i = Math.round(valor) - escala.min;
  return escala.labels[Math.min(Math.max(i, 0), escala.labels.length - 1)] ?? null;
}

export type Tema = "forcas" | "desenvolvimento" | "outros";

/** De que trata uma pergunta aberta: forças, desenvolvimento ou outra coisa. */
export function temaDaPergunta(pergunta: string): Tema {
  const p = pergunta.toLowerCase();
  if (/melhori|desenvolv|aprimor|evolu|oportunidade|poderia|precisa/.test(p)) return "desenvolvimento";
  if (/fortalez|talent|potencial|pontos? fortes?|destaq|admir|faz bem|reconhe/.test(p)) return "forcas";
  return "outros";
}

export type Leitura = "acima" | "abaixo" | "alinhado";

/** Autoavaliação comparada com os pares (gap = auto − pares). */
export function leituraDaDiferenca(gap: number | null, tolerancia = 0.25): Leitura | null {
  if (gap == null) return null;
  if (gap >= tolerancia) return "acima";
  if (gap <= -tolerancia) return "abaixo";
  return "alinhado";
}

/** Quantas notas dos pares caíram em cada ponto da escala. */
export function distribuicao(notas: number[], escala: Escala): number[] {
  const n = escala.max - escala.min + 1;
  const contagem = Array.from({ length: n }, () => 0);
  for (const v of notas) {
    const i = Math.round(v) - escala.min;
    if (i >= 0 && i < n) contagem[i] += 1;
  }
  return contagem;
}

export function desvioPadrao(notas: number[]): number | null {
  if (notas.length < 2) return null;
  const m = notas.reduce((a, b) => a + b, 0) / notas.length;
  return Math.sqrt(notas.reduce((a, v) => a + (v - m) ** 2, 0) / notas.length);
}

/** Parágrafos da leitura dos números, em linguagem de devolutiva. */
export function textoDaLeitura(p: Evaluatee, mediaGrupo: number | null, escala: Escala): string[] {
  const nome = primeiroNome(p.name);
  const out: string[] = [];
  if (p.peerAvg != null) {
    const rot = rotuloDaEscala(p.peerAvg, escala);
    out.push(`Na média dos ${p.peers} pares que avaliaram, ${nome} recebeu ${numero(p.peerAvg)} numa escala de ${escala.min} a ${escala.max}${rot ? `, o que corresponde a “${rot}”` : ""}.`);
  }
  const l = leituraDaDiferenca(p.gap);
  if (l === "alinhado") {
    out.push("A autoavaliação está alinhada com a percepção dos pares: o que você enxerga em si é, em linhas gerais, o que o grupo também enxerga. Esse alinhamento é uma boa base para escolher onde investir.");
  } else if (l === "acima") {
    out.push(`A autoavaliação ficou ${numero(Math.abs(p.gap!))} ponto acima da média dos pares. Diferenças assim costumam indicar pontos cegos: comportamentos cujo impacto chega aos outros de um jeito diferente do pretendido. Os comentários a seguir ajudam a entender onde.`);
  } else if (l === "abaixo") {
    out.push(`A autoavaliação ficou ${numero(Math.abs(p.gap!))} ponto abaixo da média dos pares: o grupo reconhece em você mais do que você mesmo(a) reconhece. Vale olhar com atenção para as forças apontadas — podem ser capacidades a usar com mais intenção.`);
  }
  if (p.peerAvg != null && mediaGrupo != null) {
    const d = p.peerAvg - mediaGrupo;
    out.push(Math.abs(d) < 0.15
      ? `O resultado está em linha com a média do grupo avaliado (${numero(mediaGrupo)}).`
      : `Em relação à média do grupo avaliado (${numero(mediaGrupo)}), o resultado está ${numero(Math.abs(d))} ${d > 0 ? "acima" : "abaixo"}.`);
  }
  const dp = desvioPadrao(p.peerRatings);
  if (dp != null) {
    out.push(dp <= 0.5
      ? "As notas dos pares são bem próximas entre si: a percepção do grupo é consistente."
      : dp >= 1
        ? "As notas dos pares variam bastante: pessoas diferentes têm experiências diferentes com você. Entender essas diferenças é tão importante quanto a média."
        : "As notas dos pares têm alguma variação, o que é natural num grupo com relações e contextos diferentes.");
  }
  return out;
}

// ── Recursos (fontes e logo) ────────────────────────────────────────────────

export interface Recursos { fontes: Record<number, string> | null; logo: { dados: string; w: number; h: number } | null }

const PESOS = [400, 500, 600, 700] as const;
let fontesEmCache: Promise<Record<number, string> | null> | null = null;

function emBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Poppins (a fonte do Atlas), servida em /fonts. Sem ela, cai para Helvetica. */
function carregarFontes(): Promise<Record<number, string> | null> {
  fontesEmCache ??= Promise.all(PESOS.map(async (p) => {
    const r = await fetch(`/fonts/Poppins-${p}.ttf`);
    if (!r.ok) throw new Error(`fonte ${p}: ${r.status}`);
    return [p, emBase64(await r.arrayBuffer())] as const;
  })).then((pares) => Object.fromEntries(pares)).catch((e) => {
    console.warn("Relatório 360: fonte Poppins indisponível, usando Helvetica", e);
    fontesEmCache = null;
    return null;
  });
  return fontesEmCache;
}

/** Logo da empresa como PNG (qualquer formato que o navegador desenhe). */
async function carregarLogo(url: string | null | undefined): Promise<Recursos["logo"]> {
  if (!url) return null;
  try {
    const r = await fetch(url, { mode: "cors" });
    if (!r.ok) return null;
    const img = await createImageBitmap(await r.blob());
    const canvas = document.createElement("canvas");
    const escala = Math.min(1, 600 / Math.max(img.width, img.height));
    canvas.width = Math.max(1, Math.round(img.width * escala));
    canvas.height = Math.max(1, Math.round(img.height * escala));
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return { dados: canvas.toDataURL("image/png"), w: canvas.width, h: canvas.height };
  } catch {
    return null;
  }
}

export async function carregarRecursos(logoUrl?: string | null): Promise<Recursos> {
  const [fontes, logo] = await Promise.all([carregarFontes(), carregarLogo(logoUrl)]);
  return { fontes, logo };
}

// ── Desenho ─────────────────────────────────────────────────────────────────

const COR = {
  navy: "#071A34",
  navy2: "#0E2A52",
  azul: "#15498D",
  brilho: "#4F8EF0",
  tinta: "#0B1B33",
  texto: "#2A3A50",
  suave: "#5B6B80",
  claro: "#8A97A8",
  linha: "#E1E7EF",
  fundo: "#F4F7FB",
  azulClaro: "#EAF1FB",
  verde: "#12806F",
  verdeClaro: "#E7F5F2",
  ambar: "#B86E0B",
  ambarClaro: "#FDF3E4",
  coral: "#C2452D",
  branco: "#FFFFFF",
};

/** Símbolo do Atlas (src/assets/atlas-mark.svg), só retas: vira um polígono. */
const MARCA = "48.53,0 49.35,0 49.35,0.47 51.35,4.23 51.94,5.41 52.88,7.64 53.47,8.81 56.17,13.98 59.69,21.15 61.1,23.97 70.27,42.54 71.09,44.18 75.21,52.53 76.03,54.17 79.44,61.1 80.96,64.16 82.37,66.98 84.49,71.33 85.19,73.09 86.13,74.97 86.84,76.5 86.37,76.62 81.9,74.38 77.09,71.92 74.74,71.09 71.68,69.68 69.21,68.98 67.57,68.27 63.57,67.45 60.05,60.4 57.81,55.7 56.29,52.17 54.29,48.3 53.58,46.53 50.06,39.48 49.35,38.19 48.77,38.31 47.24,41.48 45.83,44.3 44.89,46.65 42.89,50.41 41.95,52.64 40.66,55.35 38.07,60.28 37.37,61.69 36.43,64.04 33.73,69.45 33.25,70.39 33.61,70.74 34.31,70.74 38.19,70.04 44.54,69.57 50.65,69.57 54.99,69.8 61.1,70.62 64.51,71.33 68.04,72.39 70.74,73.21 73.91,74.15 76.38,75.32 81.55,77.67 85.9,80.38 89.78,83.31 93.54,87.07 96.36,90.95 97.77,93.77 98.59,95.53 98.59,100 79.55,100 76.73,97.41 71.68,93.77 66.98,91.07 63.69,89.54 61.22,88.72 58.52,87.9 56.17,87.31 53.7,86.72 50.76,86.49 46.18,86.49 43.36,86.72 39.37,87.54 36.9,88.25 33.61,89.42 31.96,90.13 25.15,93.77 20.33,97.18 18.1,99.06 17.39,99.41 0,99.53 0,98.59 2.82,93.54 5.64,87.78 8.46,82.02 11.52,75.56 13.51,71.45 16.1,66.51 19.04,60.52 23.15,52.17 25.97,46.42 30.9,36.43 34.67,28.44 37.37,23.27 39.48,18.92 41.6,14.69 44.42,8.93 47.24,3.17"
  .split(" ").map((p) => p.split(",").map(Number) as [number, number]);

export interface DadosRelatorio {
  pessoa: Evaluatee;
  survey: NonNullable<Round360["survey"]>;
  company: Round360["company"];
  /** Média dos pares de todo o grupo avaliado. */
  mediaGrupo: number | null;
  recursos: Recursos;
  emitidoEm?: Date;
}

type Peso = 400 | 500 | 600 | 700;

export function montarRelatorio360(d: DadosRelatorio): jsPDF {
  const { pessoa, survey, company, mediaGrupo, recursos } = d;
  const escala: Escala = { min: survey.scale_min ?? 1, max: survey.scale_max ?? 5, labels: survey.scale_labels ?? [] };
  const nome = pessoa.name;
  const nome1 = primeiroNome(nome);
  const tituloCurto = survey.title.replace(/^\s*avalia[cç][aã]o\s*360\s*[°º]?\s*[—–:-]?\s*/i, "").trim() || survey.title;
  const emitido = (d.emitidoEm ?? new Date()).toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });

  const doc = new jsPDF({ unit: "pt", format: "a4", compress: true });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 50;
  const CW = W - M * 2;
  const TOPO = 92;
  const BASE = H - 64;

  // Fontes
  const temPoppins = !!recursos.fontes;
  if (recursos.fontes) {
    for (const p of PESOS) {
      doc.addFileToVFS(`Poppins-${p}.ttf`, recursos.fontes[p]);
      doc.addFont(`Poppins-${p}.ttf`, `Poppins${p}`, "normal");
    }
  }
  const fonte = (peso: Peso, tam: number, cor: string) => {
    if (temPoppins) doc.setFont(`Poppins${peso}`, "normal");
    else doc.setFont("helvetica", peso >= 600 ? "bold" : "normal");
    doc.setFontSize(tam);
    doc.setTextColor(cor);
  };
  const opacidade = (o: number) => doc.setGState(new (doc as unknown as { GState: new (o: { opacity: number }) => unknown }).GState({ opacity: o }) as never);
  const texto = (t: string, x: number, yy: number, o: { align?: "left" | "center" | "right"; espaco?: number } = {}) =>
    doc.text(t, x, yy, { baseline: "top", align: o.align, charSpace: o.espaco });
  const quebrar = (t: string, largura: number, peso: Peso, tam: number) => {
    fonte(peso, tam, COR.texto);
    return doc.splitTextToSize(t, largura) as string[];
  };

  const marca = (x: number, yy: number, tam: number, cor: string) => {
    const s = tam / 100;
    const [x0, y0] = MARCA[0];
    const segs = MARCA.slice(1).map(([px, py], i) => [(px - MARCA[i][0]) * s, (py - MARCA[i][1]) * s]);
    doc.setFillColor(cor);
    doc.lines(segs, x + x0 * s, yy + y0 * s, [1, 1], "F", true);
  };

  let y = TOPO;

  const cabecalho = () => {
    doc.setFillColor(COR.navy);
    doc.rect(0, 0, W, 54, "F");
    marca(M, 17, 20, COR.branco);
    fonte(700, 9, COR.branco);
    texto("ATLAS", M + 28, 19, { espaco: 2 });
    fonte(400, 8, "#A9B8CC");
    texto(`Avaliação 360° · ${tituloCurto}`, M + 28, 31);
    fonte(600, 9, COR.branco);
    texto(nome, W - M, 19, { align: "right" });
    fonte(400, 8, "#A9B8CC");
    texto(pessoa.role ?? "", W - M, 31, { align: "right" });
  };
  const novaPagina = () => {
    doc.addPage();
    cabecalho();
    y = TOPO;
  };
  const garantir = (h: number) => { if (y + h > BASE) novaPagina(); };

  const paragrafo = (t: string, o: { x?: number; largura?: number; peso?: Peso; tam?: number; cor?: string; entre?: number } = {}) => {
    const tam = o.tam ?? 10;
    const lh = tam * (o.entre ?? 1.5);
    const ls = quebrar(t, o.largura ?? CW, o.peso ?? 400, tam);
    fonte(o.peso ?? 400, tam, o.cor ?? COR.texto);
    for (const l of ls) {
      garantir(lh);
      fonte(o.peso ?? 400, tam, o.cor ?? COR.texto);
      texto(l, o.x ?? M, y);
      y += lh;
    }
  };

  const secao = (sobre: string, titulo: string, cor: string, intro?: string) => {
    garantir(96);
    doc.setFillColor(cor);
    doc.roundedRect(M, y + 1, 18, 4, 2, 2, "F");
    fonte(600, 8, cor);
    texto(sobre.toUpperCase(), M + 26, y - 1, { espaco: 1.4 });
    y += 16;
    fonte(700, 19, COR.tinta);
    texto(titulo, M, y);
    y += 30;
    if (intro) { paragrafo(intro, { tam: 9.5, cor: COR.suave }); y += 6; }
  };

  /** Cartão de texto com barra de cor à esquerda; parte entre páginas se for longo. */
  const cartao = (t: string, o: { barra: string; fundo: string; rotulo?: string; corRotulo?: string; aspas?: boolean }) => {
    const pad = 14;
    const tam = 10;
    const lh = tam * 1.55;
    const largura = CW - pad * 2 - (o.aspas ? 14 : 0);
    const ls = quebrar(t, largura, 400, tam);
    const hRotulo = o.rotulo ? 16 : 0;
    const h = pad * 2 + hRotulo + ls.length * lh - 4;
    const xTexto = M + pad + (o.aspas ? 14 : 0);
    if (h <= BASE - TOPO) {
      garantir(h + 10);
      doc.setFillColor(o.fundo);
      doc.roundedRect(M, y, CW, h, 10, 10, "F");
      doc.setFillColor(o.barra);
      doc.roundedRect(M, y, 3.5, h, 1.75, 1.75, "F");
      let yy = y + pad;
      if (o.rotulo) {
        fonte(600, 7.5, o.corRotulo ?? o.barra);
        texto(o.rotulo.toUpperCase(), M + pad, yy, { espaco: 1.1 });
        yy += hRotulo;
      }
      if (o.aspas) {
        fonte(700, 22, o.barra);
        opacidade(0.35);
        texto("“", M + pad - 2, yy - 6);
        opacidade(1);
      }
      fonte(400, tam, COR.texto);
      for (const l of ls) { texto(l, xTexto, yy); yy += lh; }
      y += h + 10;
      return;
    }
    // Comentário maior que uma página: linhas corridas com a barra em cada trecho.
    let inicio = y;
    for (const l of ls) {
      if (y + lh > BASE) {
        doc.setFillColor(o.barra);
        doc.rect(M, inicio, 3.5, y - inicio, "F");
        novaPagina();
        inicio = y;
      }
      fonte(400, tam, COR.texto);
      texto(l, xTexto, y);
      y += lh;
    }
    doc.setFillColor(o.barra);
    doc.rect(M, inicio, 3.5, y - inicio, "F");
    y += 10;
  };

  // ── Capa ──
  const hCapa = 500;
  doc.setFillColor(COR.navy);
  doc.rect(0, 0, W, hCapa, "F");
  // Brilhos da marca
  opacidade(0.18);
  doc.setFillColor(COR.azul);
  doc.circle(W - 40, 70, 210, "F");
  opacidade(0.12);
  doc.setFillColor(COR.brilho);
  doc.circle(W - 150, hCapa - 20, 150, "F");
  opacidade(0.06);
  marca(W - 300, 150, 330, COR.branco);
  opacidade(1);

  doc.setFillColor(COR.branco);
  doc.rect(0, hCapa, W, H - hCapa, "F");

  marca(M, 52, 26, COR.branco);
  fonte(700, 12, COR.branco);
  texto("ATLAS", M + 36, 54, { espaco: 3 });
  fonte(400, 8, "#A9B8CC");
  texto("Desenvolvimento de lideranças · Grou", M + 36, 70);

  // Logo da empresa
  if (recursos.logo) {
    const caixaW = 120, caixaH = 54;
    doc.setFillColor(COR.branco);
    doc.roundedRect(W - M - caixaW, 42, caixaW, caixaH, 10, 10, "F");
    const r = Math.min((caixaW - 20) / recursos.logo.w, (caixaH - 16) / recursos.logo.h);
    const lw = recursos.logo.w * r, lh2 = recursos.logo.h * r;
    try {
      doc.addImage(recursos.logo.dados, "PNG", W - M - caixaW + (caixaW - lw) / 2, 42 + (caixaH - lh2) / 2, lw, lh2);
    } catch { /* logo ilegível: segue sem ela */ }
  } else if (company?.name) {
    fonte(600, 9, COR.branco);
    texto(company.name, W - M, 56, { align: "right" });
  }

  fonte(600, 9, COR.brilho);
  texto("RELATÓRIO INDIVIDUAL", M, 190, { espaco: 2.4 });
  fonte(700, 38, COR.branco);
  texto("Avaliação 360°", M, 206);
  fonte(400, 13, "#C7D3E3");
  const subtitulo = [tituloCurto, survey.wave_label ? `rodada ${survey.wave_label}` : null].filter(Boolean).join(" · ");
  quebrar(subtitulo, CW - 40, 400, 13).slice(0, 3).forEach((l, i) => { fonte(400, 13, "#C7D3E3"); texto(l, M, 258 + i * 18); });

  doc.setDrawColor("#2A4A78");
  doc.setLineWidth(0.8);
  doc.line(M, 330, M + 60, 330);
  fonte(400, 9, "#A9B8CC");
  texto("PREPARADO PARA", M, 350, { espaco: 1.6 });
  fonte(700, 26, COR.branco);
  const linhasNome = quebrar(nome, CW, 700, 26);
  let yNome = 366;
  for (const l of linhasNome) { fonte(700, 26, COR.branco); texto(l, M, yNome); yNome += 32; }
  if (pessoa.role) { fonte(400, 12, "#C7D3E3"); texto(pessoa.role, M, yNome + 2); }

  // Informações da rodada
  y = hCapa + 34;
  const infos: [string, string][] = [
    ["Avaliações de pares", `${pessoa.peers}${pessoa.expectedPeers ? ` de ${pessoa.expectedPeers}` : ""}`],
    ["Autoavaliação", pessoa.selfRating != null || pessoa.selfTexts.length ? "Concluída" : "Não enviada"],
    ["Empresa", company?.name ?? "—"],
    ["Emitido em", emitido],
  ];
  const colW = CW / infos.length;
  infos.forEach(([k, v], i) => {
    const x = M + i * colW;
    fonte(500, 7.5, COR.claro);
    texto(k.toUpperCase(), x, y, { espaco: 1 });
    const vs = quebrar(v, colW - 12, 600, 10.5);
    vs.slice(0, 3).forEach((l, j) => { fonte(600, 10.5, COR.tinta); texto(l, x, y + 14 + j * 14); });
  });
  y += 70;
  doc.setDrawColor(COR.linha);
  doc.setLineWidth(0.6);
  doc.line(M, y, W - M, y);
  y += 22;
  fonte(700, 12, COR.tinta);
  texto("Sobre este relatório", M, y);
  y += 22;
  paragrafo(`Este relatório reúne como ${nome1} foi percebido(a) pelos colegas de ${company?.name ?? "trabalho"} nesta rodada da avaliação 360°, ao lado da própria autoavaliação. A média considera apenas as notas dos pares; a autoavaliação aparece à parte, para mostrar onde as duas visões se encontram e onde se afastam.`, { tam: 9.5, cor: COR.suave });
  y += 8;
  doc.setFillColor(COR.azulClaro);
  doc.roundedRect(M, y, CW, 40, 10, 10, "F");
  fonte(600, 8.5, COR.azul);
  texto("CONFIDENCIAL", M + 16, y + 9, { espaco: 1.2 });
  fonte(400, 8.5, COR.texto);
  texto("Uso exclusivo da pessoa avaliada e da coordenação do processo. Os comentários dos pares", M + 16, y + 21);
  texto("são apresentados sem identificação de quem os escreveu.", M + 16, y + 31);

  // ── Resultado em números ──
  novaPagina();
  secao("Visão geral", "Seu resultado em números", COR.azul);

  const leitura = leituraDaDiferenca(pessoa.gap);
  const tiles: { rotulo: string; valor: string; sub: string; destaque?: boolean; cor?: string }[] = [
    { rotulo: "Percepção dos pares", valor: pessoa.peerAvg != null ? numero(pessoa.peerAvg) : "—", sub: rotuloDaEscala(pessoa.peerAvg, escala) ?? `${pessoa.peers} avaliações`, destaque: true },
    { rotulo: "Autoavaliação", valor: pessoa.selfRating != null ? numero(pessoa.selfRating, Number.isInteger(pessoa.selfRating) ? 0 : 2) : "—", sub: rotuloDaEscala(pessoa.selfRating, escala) ?? "—" },
    {
      rotulo: "Diferença",
      valor: pessoa.gap != null ? `${pessoa.gap > 0 ? "+" : ""}${numero(pessoa.gap)}` : "—",
      sub: leitura === "acima" ? "Se vê acima dos pares" : leitura === "abaixo" ? "Se vê abaixo dos pares" : leitura === "alinhado" ? "Visões alinhadas" : "—",
      cor: leitura === "acima" ? COR.ambar : leitura === "abaixo" ? COR.azul : COR.verde,
    },
    { rotulo: "Média do grupo", valor: mediaGrupo != null ? numero(mediaGrupo) : "—", sub: "Referência dos avaliados" },
  ];
  const gap = 10;
  const tw = (CW - gap * 3) / 4;
  const th = 92;
  garantir(th + 10);
  tiles.forEach((t, i) => {
    const x = M + i * (tw + gap);
    doc.setFillColor(t.destaque ? COR.navy : COR.fundo);
    doc.roundedRect(x, y, tw, th, 12, 12, "F");
    fonte(500, 8, t.destaque ? "#A9B8CC" : COR.suave);
    texto(t.rotulo, x + 14, y + 14);
    fonte(700, 25, t.destaque ? COR.branco : t.cor ?? COR.tinta);
    texto(t.valor, x + 14, y + 30);
    const sub = quebrar(t.sub, tw - 24, 500, 7.5).slice(0, 2);
    sub.forEach((l, j) => { fonte(500, 7.5, t.destaque ? "#C7D3E3" : COR.suave); texto(l, x + 14, y + 66 + j * 10); });
  });
  y += th + 28;

  // Posição na escala
  garantir(150);
  fonte(700, 11.5, COR.tinta);
  texto("Onde você está na escala", M, y);
  y += 18;
  fonte(400, 8.5, COR.suave);
  texto(`De ${escala.min} a ${escala.max}. As marcas mostram a média dos pares, a sua autoavaliação e a média do grupo.`, M, y);
  y += 62;
  const xEsc = (v: number) => M + 10 + ((v - escala.min) / Math.max(1, escala.max - escala.min)) * (CW - 20);
  const yTrilho = y;
  doc.setFillColor(COR.linha);
  doc.roundedRect(M + 10, yTrilho - 3, CW - 20, 6, 3, 3, "F");
  if (pessoa.peerAvg != null) {
    doc.setFillColor(COR.azulClaro);
    doc.roundedRect(M + 10, yTrilho - 3, xEsc(pessoa.peerAvg) - M - 10, 6, 3, 3, "F");
  }
  for (let v = escala.min; v <= escala.max; v++) {
    doc.setFillColor(COR.branco);
    doc.setDrawColor(COR.claro);
    doc.setLineWidth(0.8);
    doc.circle(xEsc(v), yTrilho, 3, "FD");
    fonte(600, 8.5, COR.tinta);
    texto(String(v), xEsc(v), yTrilho + 10, { align: "center" });
    const rot = escala.labels[v - escala.min];
    if (rot) {
      quebrar(rot, (CW - 20) / (escala.max - escala.min + 1), 400, 7).slice(0, 2)
        .forEach((l, j) => { fonte(400, 7, COR.claro); texto(l, xEsc(v), yTrilho + 22 + j * 9, { align: "center" }); });
    }
  }
  // Marcadores (rótulos acima, em alturas diferentes para não se sobreporem)
  const marcadores: { v: number | null; cor: string; rotulo: string; forma: "circulo" | "losango" | "linha" }[] = [
    { v: mediaGrupo, cor: COR.claro, rotulo: `Grupo ${mediaGrupo != null ? numero(mediaGrupo) : ""}`, forma: "linha" },
    { v: pessoa.selfRating, cor: COR.verde, rotulo: `Você ${pessoa.selfRating ?? ""}`, forma: "losango" },
    { v: pessoa.peerAvg, cor: COR.navy, rotulo: `Pares ${pessoa.peerAvg != null ? numero(pessoa.peerAvg) : ""}`, forma: "circulo" },
  ];
  const ocupados: number[][] = [];
  const postos = marcadores.filter((m) => m.v != null).map((m) => {
    const x = xEsc(m.v!);
    let linha = 0;
    while ((ocupados[linha] ?? []).some((ox) => Math.abs(ox - x) < 64)) linha++;
    (ocupados[linha] ??= []).push(x);
    return { ...m, x, yRot: yTrilho - 18 - linha * 13 };
  });
  // Primeiro as hastes, depois os rótulos com fundo (a haste de cima não corta o de baixo).
  for (const m of postos) {
    doc.setDrawColor(m.cor);
    doc.setLineWidth(0.6);
    doc.line(m.x, m.yRot + 10, m.x, yTrilho - 5);
  }
  for (const m of postos) {
    fonte(600, 7.5, m.cor);
    const lw = doc.getTextWidth(m.rotulo) + 8;
    doc.setFillColor(COR.branco);
    doc.roundedRect(m.x - lw / 2, m.yRot - 1.5, lw, 11, 3, 3, "F");
    texto(m.rotulo, m.x, m.yRot, { align: "center" });
  }
  postos.forEach((m) => {
    const x = m.x;
    doc.setFillColor(m.cor);
    if (m.forma === "circulo") doc.circle(x, yTrilho, 6, "F");
    else if (m.forma === "losango") doc.lines([[5.5, 5.5], [-5.5, 5.5], [-5.5, -5.5], [5.5, -5.5]], x, yTrilho - 5.5, [1, 1], "F", true);
    else { doc.setLineWidth(2); doc.line(x, yTrilho - 8, x, yTrilho + 8); }
  });
  y = yTrilho + 50;

  // Distribuição das notas
  const dist = distribuicao(pessoa.peerRatings, escala);
  const maxDist = Math.max(1, ...dist);
  garantir(140);
  fonte(700, 11.5, COR.tinta);
  texto("Como os pares distribuíram as notas", M, y);
  y += 18;
  fonte(400, 8.5, COR.suave);
  texto(`${pessoa.peerRatings.length} notas de pares. Cada barra mostra quantas caíram em cada ponto da escala.`, M, y);
  y += 22;
  const hGraf = 64;
  const nBar = dist.length;
  const slot = CW / nBar;
  const bw = Math.min(54, slot - 18);
  dist.forEach((c, i) => {
    const x = M + i * slot + (slot - bw) / 2;
    const h = (c / maxDist) * hGraf;
    doc.setFillColor(COR.fundo);
    doc.roundedRect(x, y, bw, hGraf, 6, 6, "F");
    if (c > 0) {
      doc.setFillColor(i >= nBar - 2 ? COR.azul : i === nBar - 3 ? "#7FA3D3" : "#B9CCE6");
      doc.roundedRect(x, y + hGraf - h, bw, h, 6, 6, "F");
      fonte(700, 10, h > 22 ? COR.branco : COR.tinta);
      texto(String(c), x + bw / 2, h > 22 ? y + hGraf - h + 6 : y + hGraf - h - 15, { align: "center" });
    }
    fonte(600, 8.5, COR.tinta);
    texto(String(escala.min + i), x + bw / 2, y + hGraf + 6, { align: "center" });
  });
  y += hGraf + 26;

  // Leitura
  const leituras = textoDaLeitura(pessoa, mediaGrupo, escala);
  if (leituras.length) {
    const ls = leituras.map((t) => quebrar(t, CW - 36, 400, 9.5));
    const h = 40 + ls.reduce((s, l) => s + l.length * 14.5 + 6, 0);
    garantir(Math.min(h, BASE - TOPO));
    doc.setFillColor(COR.azulClaro);
    doc.roundedRect(M, y, CW, h, 12, 12, "F");
    fonte(700, 10.5, COR.azul);
    texto("Leitura do resultado", M + 18, y + 14);
    let yy = y + 34;
    for (const bloco of ls) {
      for (const l of bloco) { fonte(400, 9.5, COR.texto); texto(l, M + 18, yy); yy += 14.5; }
      yy += 6;
    }
    y += h + 10;
  }

  // Metodologia: cabe no fim desta página? Senão vai para o fim do relatório.
  const textoMetodologia = `Média dos pares: média simples das notas dos colegas, sem a autoavaliação, na escala de ${escala.min} a ${escala.max}. Diferença: autoavaliação menos a média dos pares (até ${numero(0.25)} ponto, visões alinhadas). Média do grupo: média dos resultados de todas as pessoas avaliadas. O resultado só é liberado com ao menos 3 avaliações de pares; os comentários não identificam quem escreveu.`;
  const alturaMetodologia = () => 16 + quebrar(textoMetodologia, CW, 400, 7.5).length * 7.5 * 1.45;
  const metodologia = () => {
    garantir(alturaMetodologia());
    y += 4;
    fonte(600, 7.5, COR.claro);
    texto("METODOLOGIA", M, y, { espaco: 1.2 });
    y += 12;
    paragrafo(textoMetodologia, { tam: 7.5, cor: COR.claro, entre: 1.45 });
  };
  let metodologiaFeita = false;
  if (y + alturaMetodologia() <= BASE) {
    metodologia();
    metodologiaFeita = true;
  }

  // ── Comentários por tema ──
  const porTema = (lista: { question: string; text: string }[]) => {
    const m = new Map<string, { tema: Tema; pergunta: string; textos: string[] }>();
    for (const t of lista) {
      const pergunta = personalizar(t.question, nome);
      const k = pergunta || "—";
      if (!m.has(k)) m.set(k, { tema: temaDaPergunta(pergunta), pergunta, textos: [] });
      m.get(k)!.textos.push(t.text.trim());
    }
    return [...m.values()];
  };
  const proprios = porTema(pessoa.selfTexts);
  const pares = porTema(pessoa.peerTexts);

  const blocoTema = (tema: Tema, sobre: string, titulo: string, cor: string, fundo: string, intro: string) => {
    const meus = proprios.filter((p) => p.tema === tema);
    const deles = pares.filter((p) => p.tema === tema);
    if (!meus.length && !deles.length) return;
    novaPagina();
    secao(sobre, titulo, cor, intro);
    for (const p of meus) {
      for (const t of p.textos) cartao(t, { barra: COR.verde, fundo: COR.verdeClaro, rotulo: "Como você se vê", corRotulo: COR.verde });
    }
    for (const p of deles) {
      garantir(60);
      y += 6;
      fonte(600, 9.5, COR.tinta);
      const perg = quebrar(p.pergunta, CW, 600, 9.5);
      for (const l of perg) { garantir(14); fonte(600, 9.5, COR.tinta); texto(l, M, y); y += 13.5; }
      fonte(400, 8, COR.claro);
      texto(`Como os pares veem · ${p.textos.length} ${p.textos.length === 1 ? "comentário" : "comentários"}`, M, y + 2);
      y += 20;
      for (const t of p.textos) cartao(t, { barra: cor, fundo: fundo, aspas: true });
    }
  };
  blocoTema("forcas", "Forças", "O que os pares reconhecem", COR.azul, COR.fundo,
    `As capacidades que os colegas mais associam a ${nome1}. Forças reconhecidas pelo grupo são alavancas: vale usá-las com intenção, inclusive para apoiar o desenvolvimento.`);
  blocoTema("desenvolvimento", "Desenvolvimento", "Oportunidades apontadas", COR.ambar, COR.ambarClaro,
    "Onde os colegas acreditam que uma mudança traria mais impacto. Não são falhas: são os pontos em que um ajuste de comportamento tende a render mais para você e para o grupo.");
  blocoTema("outros", "Outros comentários", "O que mais foi dito", COR.azul, COR.fundo, "");

  // ── Próximos passos ──
  novaPagina();
  secao("Próximos passos", "Do retorno à ação", COR.verde,
    "O valor de um 360 está no que se faz com ele. Use os passos abaixo antes e depois da conversa de devolutiva.");
  const passos: [string, string][] = [
    ["Leia com calma, mais de uma vez", "Na primeira leitura é natural reagir; na segunda, os padrões aparecem. Anote o que se repete entre os comentários."],
    ["Compare as duas visões", "Onde sua autoavaliação e a dos pares coincidem, há clareza. Onde se afastam, há conversa a fazer."],
    ["Escolha poucos focos", "Dois ou três comportamentos bem escolhidos rendem mais do que uma lista longa. Prefira o que teria mais impacto no grupo."],
    ["Combine e acompanhe", "Leve o plano para a devolutiva, peça retorno aos colegas ao longo do caminho e revise em 90 dias."],
  ];
  passos.forEach(([t, s], i) => {
    const corpo = quebrar(s, CW - 44, 400, 9.5);
    garantir(26 + corpo.length * 14);
    doc.setFillColor(COR.navy);
    doc.circle(M + 12, y + 10, 12, "F");
    fonte(700, 10, COR.branco);
    texto(String(i + 1), M + 12, y + 4, { align: "center" });
    fonte(700, 10.5, COR.tinta);
    texto(t, M + 36, y + 1);
    let yy = y + 17;
    for (const l of corpo) { fonte(400, 9.5, COR.suave); texto(l, M + 36, yy); yy += 14; }
    y = yy + 10;
  });

  y += 6;
  garantir(130);
  fonte(700, 11.5, COR.tinta);
  texto("Perguntas para reflexão", M, y);
  y += 22;
  const perguntas = [
    "O que, nos comentários dos pares, mais me surpreendeu? Por quê?",
    leitura === "acima" ? "Em que situações o impacto do que faço pode estar chegando aos outros de um jeito diferente do que pretendo?"
      : leitura === "abaixo" ? "Quais forças os colegas enxergam em mim que eu ainda não uso com intenção?"
        : "Quais comportamentos sustentam o alinhamento entre a minha visão e a dos pares?",
    "Qual mudança de comportamento traria o maior impacto para o grupo nos próximos meses?",
    "De quem posso pedir retorno ao longo do caminho, e com que frequência?",
  ];
  for (const p of perguntas) {
    const ls = quebrar(p, CW - 20, 400, 9.5);
    garantir(ls.length * 14 + 6);
    doc.setFillColor(COR.verde);
    doc.circle(M + 4, y + 6, 2.2, "F");
    for (const l of ls) { fonte(400, 9.5, COR.texto); texto(l, M + 16, y); y += 14; }
    y += 6;
  }

  // PDI
  y += 10;
  const colunas = [{ t: "Foco de desenvolvimento", w: 0.3 }, { t: "Ações concretas", w: 0.36 }, { t: "Prazo", w: 0.12 }, { t: "Como vou medir", w: 0.22 }];
  const hLinha = 46;
  garantir(40 + 26 + hLinha * 3);
  fonte(700, 11.5, COR.tinta);
  texto("Plano de desenvolvimento individual (PDI)", M, y);
  y += 20;
  fonte(400, 8.5, COR.suave);
  texto("Para preencher na devolutiva ou logo depois dela.", M, y);
  y += 18;
  doc.setFillColor(COR.navy);
  doc.roundedRect(M, y, CW, 26, 8, 8, "F");
  doc.rect(M, y + 13, CW, 13, "F");
  let xc = M;
  for (const c of colunas) { fonte(600, 8.5, COR.branco); texto(c.t, xc + 10, y + 8); xc += CW * c.w; }
  y += 26;
  for (let i = 0; i < 3; i++) {
    doc.setFillColor(i % 2 ? COR.branco : COR.fundo);
    doc.rect(M, y, CW, hLinha, "F");
    xc = M;
    doc.setDrawColor(COR.linha);
    doc.setLineWidth(0.6);
    for (const c of colunas.slice(0, -1)) { xc += CW * c.w; doc.line(xc, y, xc, y + hLinha); }
    y += hLinha;
  }
  doc.line(M, y, W - M, y);
  y += 22;

  if (!metodologiaFeita) metodologia();

  // ── Rodapé em todas as páginas ──
  const total = doc.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    doc.setDrawColor(COR.linha);
    doc.setLineWidth(0.6);
    doc.line(M, H - 44, W - M, H - 44);
    fonte(400, 7.5, COR.claro);
    texto(`Confidencial · ${nome} · ${company?.name ?? ""}`, M, H - 36);
    texto(`Atlas · ${i} de ${total}`, W - M, H - 36, { align: "right" });
  }
  return doc;
}
