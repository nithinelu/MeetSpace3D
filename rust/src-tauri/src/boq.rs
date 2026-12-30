//! Excel BOQ export, ported from the Python app's boq_export.py (same sheets, columns and layout):
//! one "BOQ A/B" sheet per option (S/N, Item, Description, Qty - read by the BOQ Costing Tool as a plain hardware
//! BOQ), an "Install A/B" sheet with mounting checks, cable schedule and PoE budget, then a Summary sheet with room
//! data, coverage, notes and the 3D snapshots.
use std::path::Path;

use rust_xlsxwriter::{Color, Format, FormatAlign, FormatBorder, Image, Workbook, Worksheet, XlsxError};
use serde_json::Value;

use crate::decode_data_url;

type R = Result<(), XlsxError>;

struct Fmts {
    head: Format,
    boxed: Format,
    bold: Format,
    title13: Format,
    title14: Format,
    note: Format,
    italic: Format,
    warn: Format,
    bad: Format,
    plain: Format,
}

impl Fmts {
    fn new() -> Self {
        let boxed = Format::new().set_border(FormatBorder::Thin).set_border_color(Color::RGB(0xA6A6A6));
        Fmts {
            head: boxed
                .clone()
                .set_bold()
                .set_font_color(Color::White)
                .set_background_color(Color::RGB(0x4F81BD))
                .set_align(FormatAlign::VerticalCenter),
            warn: boxed.clone().set_bold().set_font_color(Color::RGB(0xB7791F)),
            bad: boxed.clone().set_bold().set_font_color(Color::RGB(0xC0392B)),
            boxed,
            bold: Format::new().set_bold(),
            title13: Format::new().set_bold().set_font_size(13),
            title14: Format::new().set_bold().set_font_size(14),
            note: Format::new().set_italic().set_font_color(Color::RGB(0x666666)),
            italic: Format::new().set_italic(),
            plain: Format::new(),
        }
    }
}

/// Text of a JSON value the way Python's f-strings print it (numbers without quotes, null as "").
fn txt(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Null => String::new(),
        Value::Bool(b) => if *b { "True".into() } else { "False".into() },
        other => other.to_string(),
    }
}

fn or(v: &Value, default: &str) -> String {
    if v.is_null() { default.to_string() } else { txt(v) }
}

fn sheet_name(s: String) -> String {
    s.chars().take(31).collect()
}

fn arr(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}

/// Writes a JSON value into a cell: numbers stay numbers, like openpyxl does.
fn put(ws: &mut Worksheet, row: u32, col: u16, v: &Value, f: &Format) -> R {
    match v {
        Value::Number(n) => ws.write_number_with_format(row, col, n.as_f64().unwrap_or(0.0), f).map(|_| ()),
        Value::String(s) => ws.write_string_with_format(row, col, s, f).map(|_| ()),
        Value::Bool(b) => ws.write_boolean_with_format(row, col, *b, f).map(|_| ()),
        Value::Null => ws.write_blank(row, col, f).map(|_| ()),
        other => ws.write_string_with_format(row, col, other.to_string(), f).map(|_| ()),
    }
}

fn put_str(ws: &mut Worksheet, row: u32, col: u16, s: &str, f: &Format) -> R {
    ws.write_string_with_format(row, col, s, f).map(|_| ())
}

fn head(ws: &mut Worksheet, row: u32, values: &[String], f: &Fmts) -> R {
    for (c, v) in values.iter().enumerate() {
        put_str(ws, row, c as u16, v, &f.head)?;
    }
    Ok(())
}

fn widths(ws: &mut Worksheet, list: &[f64]) -> R {
    for (c, w) in list.iter().enumerate() {
        ws.set_column_width(c as u16, *w)?;
    }
    Ok(())
}

fn strs(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

/* Rows below are counted from 1 like the Python version (r) and written at r - 1. */
pub fn write_workbook(path: &Path, p: &Value) -> R {
    let f = Fmts::new();
    let room = &p["room"];
    let name = p["name"].as_str().filter(|s| !s.is_empty()).unwrap_or("Room").to_string();
    let opts = arr(&p["options"]);
    let mut wb = Workbook::new();

    // ---- BOQ sheets
    for o in opts {
        let ws = wb.add_worksheet();
        ws.set_name(sheet_name(format!("BOQ {} - {}", txt(&o["tag"]), txt(&o["vendor"]))))?;
        head(ws, 0, &strs(&["S/N", "Item", "Description", "Qty"]), &f)?;
        for (i, row) in arr(&o["rows"]).iter().enumerate() {
            let r = (i + 1) as u32;
            ws.write_number_with_format(r, 0, (i + 1) as f64, &f.boxed)?;
            put(ws, r, 1, &row[0], &f.boxed)?; // item
            put(ws, r, 2, &row[2], &f.boxed)?; // description / note
            put(ws, r, 3, &row[1], &f.boxed)?; // qty
        }
        widths(ws, &[6.0, 62.0, 44.0, 8.0])?;
        ws.set_freeze_panes(1, 0)?;
    }

    // ---- installation sheets
    for o in opts {
        if arr(&o["runs"]).is_empty() {
            continue;
        }
        let ws = wb.add_worksheet();
        ws.set_name(sheet_name(format!("Install {} - {}", txt(&o["tag"]), txt(&o["vendor"]))))?;
        put_str(ws, 0, 0, &format!("{} · {} {} · installation", name, txt(&o["vendor"]), txt(&o["device"])), &f.title13)?;
        let cab = &o["cabling"];
        put_str(
            ws,
            1,
            0,
            &format!(
                "Route: {} · Equipment: {} · +{}% slack, {} m service loop each end",
                txt(&cab["route"]),
                txt(&cab["rack"]),
                or(&cab["slack"], "0"),
                or(&cab["loop"], "0")
            ),
            &f.note,
        )?;
        let mut r: u32 = 4;
        head(ws, r - 1, &strs(&["Mounting", "Value", "Check", "Note"]), &f)?;
        for m in arr(&o["mount"]) {
            r += 1;
            let check = txt(&m[2]);
            let label = match check.as_str() {
                "ok" => "OK",
                "warn" => "Check",
                "bad" => "Fail",
                _ => "",
            };
            put(ws, r - 1, 0, &m[0], &f.boxed)?;
            put(ws, r - 1, 1, &m[1], &f.boxed)?;
            let cf = match check.as_str() {
                "warn" => &f.warn,
                "bad" => &f.bad,
                _ => &f.boxed,
            };
            put_str(ws, r - 1, 2, label, cf)?;
            put(ws, r - 1, 3, &m[3], &f.boxed)?;
        }
        r += 2;
        head(ws, r - 1, &strs(&["#", "From", "To", "Cable", "Purpose", "Length (m)"]), &f)?;
        let first = r + 1;
        for row in arr(&o["runs"]) {
            r += 1;
            for (c, v) in arr(row).iter().enumerate() {
                put(ws, r - 1, c as u16, v, &f.boxed)?;
            }
        }
        r += 1;
        put_str(ws, r - 1, 4, "Total (all cables)", &f.bold)?;
        ws.write_formula_with_format(r - 1, 5, format!("=SUM(F{first}:F{})", r - 1).as_str(), &f.bold)?;
        r += 1;
        put_str(ws, r - 1, 4, "CAT6 total", &f.bold)?;
        ws.write_formula_with_format(
            r - 1,
            5,
            format!("=SUMIF(D{first}:D{},\"CAT6\",F{first}:F{})", r - 2, r - 2).as_str(),
            &f.bold,
        )?;
        let pw = &o["power"];
        if !pw.is_null() {
            r += 2;
            head(ws, r - 1, &strs(&["PoE peripheral", "PoE standard", "Class W", "Typical W", "Powered from"]), &f)?;
            for row in arr(&pw["rows"]) {
                r += 1;
                for (c, v) in arr(row).iter().enumerate() {
                    put(ws, r - 1, c as u16, v, &f.boxed)?;
                }
            }
            for line in arr(&pw["summary"]) {
                r += 1;
                put_str(ws, r - 1, 0, &txt(line), &f.italic)?;
            }
        }
        r += 2;
        put_str(ws, r - 1, 0, &format!("Power points: {}", txt(&cab["power"])), &f.plain)?;
        widths(ws, &[34.0, 30.0, 22.0, 14.0, 40.0, 12.0])?;
        ws.set_freeze_panes(4, 0)?;
    }

    // ---- summary
    let ws = wb.add_worksheet();
    ws.set_name("Summary")?;
    put_str(ws, 0, 0, &name, &f.title14)?;
    put_str(ws, 1, 0, &format!("MeetSpace 3D · {}", chrono::Local::now().format("%d %b %Y")), &f.note)?;
    let dual = if room["dual"].as_bool().unwrap_or(false) { "Yes" } else { "No" };
    let rows: Vec<(&str, Value)> = vec![
        ("Room type", Value::String(or(&room["layout"], "Boardroom"))),
        ("Room width (m)", room["W"].clone()),
        ("Room depth from display (m)", room["D"].clone()),
        ("Ceiling height (m)", room["H"].clone()),
        ("Seats", room["seats"].clone()),
        ("Table width (m)", room["tw"].clone()),
        ("Display to table (m)", room["gap"].clone()),
        ("Mic planning radius (%)", room["plan"].clone()),
        ("Dual displays", Value::String(dual.into())),
    ];
    head(ws, 3, &strs(&["Room", "Value"]), &f)?;
    for (i, (k, v)) in rows.iter().enumerate() {
        let row = (4 + i) as u32;
        put_str(ws, row, 0, k, &f.boxed)?;
        put(ws, row, 1, v, &f.boxed)?;
    }

    let mut r = (5 + rows.len() + 1) as u32;
    let mut cov = vec!["Coverage".to_string()];
    cov.extend(opts.iter().map(|o| format!("{} · {} {}", txt(&o["tag"]), txt(&o["vendor"]), txt(&o["device"]))));
    head(ws, r - 1, &cov, &f)?;
    let frac = |s: &Value, k: &str| Value::String(format!("{}/{}", txt(&s[k]), txt(&s["total"])));
    let metrics: Vec<(&str, Box<dyn Fn(&Value) -> Value>)> = vec![
        ("Seats fully covered", Box::new(move |s| frac(s, "ok"))),
        ("Marginal seats", Box::new(|s| s["warn"].clone())),
        ("Seats not covered", Box::new(|s| s["bad"].clone())),
        ("Camera coverage", Box::new(move |s| frac(s, "camera"))),
        ("Audio coverage", Box::new(move |s| frac(s, "audio"))),
        ("Face-on across table", Box::new(|s| Value::String(format!("{}/{}", or(&s["face"], "-"), txt(&s["total"]))))),
        ("Extra cameras", Box::new(|s| Value::String(or(&s["extra_cams"], "None")))),
        ("Minimum display (in)", Box::new(|s| s["display"].clone())),
        ("HFOV (°)", Box::new(|s| s["hfov"].clone())),
        ("Camera reach (m)", Box::new(|s| s["reach"].clone())),
        ("Mic pickup (m)", Box::new(|s| s["mic"].clone())),
        ("Add-on mics", Box::new(|s| s["addon_mics"].clone())),
    ];
    for (i, (label, get)) in metrics.iter().enumerate() {
        let row = r + i as u32; // Python row r + 1 + i, written at - 1
        put_str(ws, row, 0, label, &f.boxed)?;
        for (j, o) in opts.iter().enumerate() {
            put(ws, row, (j + 1) as u16, &get(&o["summary"]), &f.boxed)?;
        }
    }
    r += metrics.len() as u32 + 2;
    for o in opts {
        put_str(ws, r - 1, 0, &format!("Notes {}", txt(&o["tag"])), &f.bold)?;
        for note in arr(&o["notes"]) {
            r += 1;
            put_str(ws, r - 1, 0, &format!("• {}", txt(note)), &f.plain)?;
        }
        r += 2;
    }
    widths(ws, &[34.0, 36.0, 36.0])?;

    // 3D snapshots, stacked under the notes (768 × 432 px, like the Python export)
    for o in opts {
        let Some(url) = o["image"].as_str().filter(|s| !s.is_empty()) else { continue };
        let Some(bytes) = decode_data_url(url) else { continue };
        put_str(
            ws,
            r - 1,
            0,
            &format!("3D view {} · {} {}", txt(&o["tag"]), txt(&o["vendor"]), txt(&o["device"])),
            &f.bold,
        )?;
        let img = Image::new_from_buffer(&bytes)?;
        let (w, h) = (img.width(), img.height());
        let img = img.set_scale_width(768.0 / w).set_scale_height(432.0 / h);
        ws.insert_image(r, 0, &img)?; // Python anchors at A{r+1}: 0-based row r
        r += 24;
    }

    wb.save(path)
}
