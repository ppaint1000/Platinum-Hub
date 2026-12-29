// The log book on A4, to print or send if IRD asks for it.
import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { corrections, facts, fmtDate, inPeriod, km, live, nzToday, type BookData } from "./calc";

const c = StyleSheet.create({
  page: { paddingTop: 32, paddingHorizontal: 32, paddingBottom: 44, fontSize: 9, fontFamily: "Helvetica", color: "#14201f" },
  title: { fontSize: 18, fontFamily: "Helvetica-Bold" },
  sub: { fontSize: 10, color: "#56635f", marginTop: 4, marginBottom: 14 },
  facts: { flexDirection: "row", flexWrap: "wrap", marginBottom: 14 },
  fact: { width: "50%", flexDirection: "row", paddingVertical: 2 },
  label: { width: 105, color: "#56635f" },
  bold: { fontFamily: "Helvetica-Bold" },
  value: { flex: 1, fontFamily: "Helvetica-Bold", paddingRight: 8 },
  headRow: { flexDirection: "row", backgroundColor: "#eef2f1", borderBottom: "1 solid #14201f", paddingVertical: 4 },
  row: { flexDirection: "row", borderBottom: "0.5 solid #d3dad8", paddingVertical: 4 },
  h2: { fontSize: 12, fontFamily: "Helvetica-Bold", marginTop: 18, marginBottom: 4 },
  foot: { position: "absolute", bottom: 20, left: 32, right: 32, flexDirection: "row", justifyContent: "space-between", fontSize: 8, color: "#56635f" },
});
const COLS = [["Date", 11], ["Driver", 10], ["Type", 9], ["Start km", 9], ["End km", 9], ["Km", 6], ["From", 14], ["To", 14], ["Reason", 18]] as const;

// The PDF's built-in font has no arrow.
const plain = (s: string) => s.replace(/→/g, "to");

// A row must not have a `fixed` prop at all, even undefined, or it splits over two pages.
function Row({ cells, head }: { cells: string[]; head?: boolean }) {
  return (
    <View style={head ? c.headRow : c.row} wrap={false} {...(head ? { fixed: true } : {})}>
      {cells.map((x, i) => (
        <Text
          key={i}
          style={[{ width: `${COLS[i][1]}%`, paddingHorizontal: 3, textAlign: i >= 3 && i <= 5 ? "right" : "left" }, head ? c.bold : {}]}
        >
          {plain(x)}
        </Text>
      ))}
    </View>
  );
}

export function LogBookPdf({ data }: { data: BookData }) {
  const trips = live(data);
  const fixes = corrections(data);
  const outside = data.book.startDate ? trips.filter((t) => !inPeriod(data.book, t.date)).length : 0;
  return (
    <Document title={data.book.title} author="Platinum Painters NZ Limited">
      <Page size="A4" style={c.page}>
        <Text style={c.title}>{data.book.title}</Text>
        <Text style={c.sub}>Vehicle log book, Platinum Painters NZ Limited</Text>
        <View style={c.facts}>
          {facts(data).map(([k, v]) => (
            <View key={k} style={c.fact}><Text style={c.label}>{k}</Text><Text style={c.value}>{plain(v)}</Text></View>
          ))}
        </View>
        <Row head cells={COLS.map((x) => x[0])} />
        {trips.map((t) => (
          <Row
            key={t.id}
            cells={[
              fmtDate(t.date) + (data.book.startDate && !inPeriod(data.book, t.date) ? " *" : ""),
              t.driver, t.type, km(t.start), km(t.end), km(t.end - t.start), t.from, t.to, t.why,
            ]}
          />
        ))}
        {!trips.length && <Text style={{ paddingVertical: 8 }}>No trips yet.</Text>}
        {outside > 0 && <Text style={{ marginTop: 6 }}>* Outside the 90 days, so not counted in the totals.</Text>}
        {fixes.length > 0 && <Text style={c.h2} minPresenceAhead={30}>Corrections</Text>}
        {fixes.map((f, i) => (
          <Text key={i} style={{ paddingVertical: 2 }}>
            {plain(`${new Date(f.at).toLocaleString("en-NZ", { dateStyle: "medium", timeStyle: "short", timeZone: "Pacific/Auckland" })}: ${f.what}. Reason: ${f.note}`)}
          </Text>
        ))}
        <View style={c.foot} fixed>
          <Text>Printed {fmtDate(nzToday())}</Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}
