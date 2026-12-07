#include "ui/win32_ui.h"

#include "core/rustdesk_ops.h"

#include <windows.h>
#include <commctrl.h>
#include <objbase.h>
#include <objidl.h>
#include <propidl.h>
#include <gdiplus.h>

#include <cstring>
#include <filesystem>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#ifndef PW_RENDERFULLCONTENT
#define PW_RENDERFULLCONTENT 0x00000002
#endif

namespace wartung {
namespace {

constexpr UINT WM_APP_PROGRESS = WM_APP + 101;
constexpr UINT WM_APP_DONE = WM_APP + 102;

constexpr int kIdStartBtn = 1001;
constexpr int kIdCloseBtn = 1002;
constexpr int kIdCopyBtn = 1003;
constexpr int kIdSaveBtn = 1004;
constexpr int kIdRadioWorkstation = 1005;
constexpr int kIdRadioServer = 1006;
constexpr int kIdProgress = 1007;
constexpr int kIdStatusText = 1008;
constexpr int kIdResultBox = 1009;
constexpr int kIdSummaryText = 1010;
constexpr int kIdNoticeText = 1011;

constexpr COLORREF kColorHeader = RGB(15, 23, 42);      // #0F172A
constexpr COLORREF kColorBg = RGB(248, 250, 252);       // #F8FAFC
constexpr COLORREF kColorCard = RGB(255, 255, 255);     // #FFFFFF
constexpr COLORREF kColorBorder = RGB(203, 213, 225);   // #CBD5E1
constexpr COLORREF kColorText = RGB(15, 23, 42);        // #0F172A
constexpr COLORREF kColorMuted = RGB(71, 85, 105);      // #475569
constexpr COLORREF kColorSuccess = RGB(21, 128, 61);    // #15803D
constexpr COLORREF kColorDanger = RGB(185, 28, 28);     // #B91C1C

struct ProgressMsg {
  int percent = 0;
  std::string text;
};

struct DoneMsg {
  bool ok = false;
  SpontanResult spontan;
  FestzugangResult festzugang;
};

struct WindowState {
  UiLaunchArgs args;
  OneClickConfig cfg;
  bool config_valid = false;
  std::string config_error;
  bool running = false;
  bool finished = false;
  FestzugangResult last_festzugang;

  UINT dpi = 96;
  HBRUSH bg_brush = nullptr;
  HBRUSH card_brush = nullptr;
  HFONT font_title = nullptr;
  HFONT font_sub = nullptr;
  HFONT font_body = nullptr;
  HFONT font_bold = nullptr;
  HFONT font_mono = nullptr;
  HFONT font_small = nullptr;

  HWND hwnd = nullptr;
  HWND btn_start = nullptr;
  HWND btn_close = nullptr;
  HWND btn_copy = nullptr;
  HWND btn_save = nullptr;
  HWND radio_ws = nullptr;
  HWND radio_srv = nullptr;
  HWND progress = nullptr;
  HWND lbl_summary = nullptr;
  HWND lbl_status = nullptr;
  HWND edit_result = nullptr;
  HWND lbl_notice = nullptr;

  int S(int px) const { return MulDiv(px, static_cast<int>(dpi), 96); }
};

HFONT create_scaled_font(int pt, int weight, const wchar_t* face, UINT dpi) {
  const int height = -MulDiv(pt, static_cast<int>(dpi), 72);
  return CreateFontW(height, 0, 0, 0, weight, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                     OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
                     DEFAULT_PITCH | FF_DONTCARE, face);
}

int get_png_encoder_clsid(CLSID* pClsid) {
  UINT num = 0;
  UINT size = 0;
  Gdiplus::GetImageEncodersSize(&num, &size);
  if (size == 0) return -1;
  std::vector<std::uint8_t> buf(size);
  auto* info = reinterpret_cast<Gdiplus::ImageCodecInfo*>(buf.data());
  if (Gdiplus::GetImageEncoders(num, size, info) != Gdiplus::Ok) return -1;
  for (UINT i = 0; i < num; ++i) {
    if (std::wcscmp(info[i].MimeType, L"image/png") == 0) {
      *pClsid = info[i].Clsid;
      return static_cast<int>(i);
    }
  }
  return -1;
}

bool save_window_proof_png(HWND hwnd, const std::filesystem::path& out_path) {
  Gdiplus::GdiplusStartupInput gdip_in;
  ULONG_PTR token = 0;
  if (Gdiplus::GdiplusStartup(&token, &gdip_in, nullptr) != Gdiplus::Ok) {
    return false;
  }

  bool saved = false;
  RECT rc{};
  GetWindowRect(hwnd, &rc);
  const int w = rc.right - rc.left;
  const int h = rc.bottom - rc.top;
  if (w > 0 && h > 0) {
    HDC screen_dc = GetDC(nullptr);
    HDC mem_dc = CreateCompatibleDC(screen_dc);
    HBITMAP bmp = CreateCompatibleBitmap(screen_dc, w, h);
    HGDIOBJ old = SelectObject(mem_dc, bmp);

    if (!PrintWindow(hwnd, mem_dc, PW_RENDERFULLCONTENT)) {
      if (!PrintWindow(hwnd, mem_dc, 0)) {
        SendMessageW(hwnd, WM_PRINT, reinterpret_cast<WPARAM>(mem_dc),
                     PRF_CLIENT | PRF_CHILDREN | PRF_NONCLIENT | PRF_ERASEBKGND);
      }
    }
    SelectObject(mem_dc, old);

    std::error_code ec;
    if (out_path.has_parent_path()) {
      std::filesystem::create_directories(out_path.parent_path(), ec);
    }

    Gdiplus::Bitmap gbmp(bmp, nullptr);
    CLSID png_clsid{};
    if (get_png_encoder_clsid(&png_clsid) >= 0) {
      saved = (gbmp.Save(out_path.c_str(), &png_clsid, nullptr) == Gdiplus::Ok);
    }

    DeleteObject(bmp);
    DeleteDC(mem_dc);
    ReleaseDC(nullptr, screen_dc);
  }

  Gdiplus::GdiplusShutdown(token);
  return saved;
}

void copy_text_to_clipboard(HWND hwnd, const std::string& utf8_text) {
  const std::wstring w = utf8_to_wide(utf8_text);
  if (!OpenClipboard(hwnd)) return;
  EmptyClipboard();
  const SIZE_T bytes = (w.size() + 1) * sizeof(wchar_t);
  HGLOBAL hmem = GlobalAlloc(GMEM_MOVEABLE, bytes);
  if (hmem) {
    void* dst = GlobalLock(hmem);
    if (dst) {
      std::memcpy(dst, w.c_str(), bytes);
      GlobalUnlock(hmem);
      SetClipboardData(CF_UNICODETEXT, hmem);
    } else {
      GlobalFree(hmem);
    }
  }
  CloseClipboard();
}

void set_ctrl_text(HWND ctrl, const std::string& text) {
  if (!ctrl) return;
  const std::wstring w = utf8_to_wide(text);
  SetWindowTextW(ctrl, w.c_str());
}

std::string build_credentials_display(const FestzugangResult& res) {
  std::string out =
      "RustDesk-ID:  " + res.rustdesk_id + "\r\n" +
      "Geraetetyp:   " + (res.profile == "server" ? "Server (Festzugang)" : "Arbeitsplatz (mit Bestaetigung)") + "\r\n" +
      "Passwort:     " + res.permanent_password + "\r\n" +
      "Server:       " + res.server;
  if (!res.enrollment_note.empty()) {
    out += "\r\nStatus:       " + res.enrollment_note;
  }
  return out;
}

void start_worker_thread(WindowState* st) {
  if (!st || st->running || !st->config_valid) return;

  if (st->args.is_festzugang) {
    const LRESULT srv_checked = SendMessageW(st->radio_srv, BM_GETCHECK, 0, 0);
    st->cfg.profile = (srv_checked == BST_CHECKED) ? "server" : "workstation";
    st->cfg.mode = "festzugang";
  } else {
    st->cfg.mode = "spontan";
  }

  st->running = true;
  EnableWindow(st->btn_start, FALSE);
  if (st->radio_ws) EnableWindow(st->radio_ws, FALSE);
  if (st->radio_srv) EnableWindow(st->radio_srv, FALSE);
  SendMessageW(st->progress, PBM_SETPOS, 5, 0);
  set_ctrl_text(st->lbl_status, "Starte Vorgang...");

  const OneClickConfig cfg_copy = st->cfg;
  const bool dry_run = st->args.dry_run;
  const bool is_fest = st->args.is_festzugang;
  HWND hwnd = st->hwnd;

  std::thread([hwnd, cfg_copy, dry_run, is_fest]() {
    auto report = [hwnd](int pct, const std::string& txt) {
      auto* msg = new ProgressMsg{pct, txt};
      PostMessageW(hwnd, WM_APP_PROGRESS, 0, reinterpret_cast<LPARAM>(msg));
    };

    auto* done = new DoneMsg{};
    if (is_fest) {
      done->festzugang = run_festzugang_workflow(cfg_copy, dry_run, report);
      done->ok = done->festzugang.ok;
    } else {
      done->spontan = run_spontan_workflow(cfg_copy, dry_run, report);
      done->ok = done->spontan.ok;
    }
    PostMessageW(hwnd, WM_APP_DONE, 0, reinterpret_cast<LPARAM>(done));
  }).detach();
}

LRESULT CALLBACK MainWndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
  auto* st = reinterpret_cast<WindowState*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));

  switch (msg) {
    case WM_CREATE: {
      auto* cs = reinterpret_cast<CREATESTRUCTW*>(lParam);
      st = reinterpret_cast<WindowState*>(cs->lpCreateParams);
      SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(st));
      st->hwnd = hwnd;
      st->dpi = GetDpiForWindow(hwnd);
      if (st->dpi == 0) st->dpi = 96;

      st->bg_brush = CreateSolidBrush(kColorBg);
      st->card_brush = CreateSolidBrush(kColorCard);
      st->font_title = create_scaled_font(13, FW_BOLD, L"Segoe UI", st->dpi);
      st->font_sub = create_scaled_font(9, FW_NORMAL, L"Segoe UI", st->dpi);
      st->font_body = create_scaled_font(10, FW_NORMAL, L"Segoe UI", st->dpi);
      st->font_bold = create_scaled_font(10, FW_SEMIBOLD, L"Segoe UI", st->dpi);
      st->font_mono = create_scaled_font(9, FW_NORMAL, L"Consolas", st->dpi);
      st->font_small = create_scaled_font(8, FW_NORMAL, L"Segoe UI", st->dpi);

      const int pad = st->S(22);
      const int cw = st->S(552);

      int y = st->S(88);
      std::string summary;
      if (st->config_valid) {
        summary = "Betreiber: " + st->cfg.operator_name + "  |  Server: " + st->cfg.server +
                  "  |  RustDesk v" + st->cfg.rustdesk_version;
      } else {
        summary = "Konfigurationsfehler: " + st->config_error;
      }

      st->lbl_summary = CreateWindowExW(
          0, L"STATIC", utf8_to_wide(summary).c_str(),
          WS_CHILD | WS_VISIBLE | SS_LEFT | SS_NOPREFIX | SS_ENDELLIPSIS,
          pad + st->S(14), y, cw - st->S(28), st->S(22),
          hwnd, reinterpret_cast<HMENU>(static_cast<INT_PTR>(kIdSummaryText)), nullptr, nullptr);
      SendMessageW(st->lbl_summary, WM_SETFONT, reinterpret_cast<WPARAM>(st->font_sub), TRUE);
      y += st->S(30);

      if (st->args.is_festzugang) {
        st->radio_ws = CreateWindowExW(
            0, L"BUTTON", L"Arbeitsplatz (Jede Sitzung am Bildschirm bestätigen — BSI-konform)",
            WS_CHILD | WS_VISIBLE | BS_AUTORADIOBUTTON | WS_GROUP,
            pad + st->S(14), y, cw - st->S(28), st->S(24),
            hwnd, reinterpret_cast<HMENU>(static_cast<INT_PTR>(kIdRadioWorkstation)), nullptr, nullptr);
        SendMessageW(st->radio_ws, WM_SETFONT, reinterpret_cast<WPARAM>(st->font_body), TRUE);
        y += st->S(26);

        st->radio_srv = CreateWindowExW(
            0, L"BUTTON", L"Server / Festzugang (Unbeaufsichtigt mit 20-stelligem Zufallspasswort)",
            WS_CHILD | WS_VISIBLE | BS_AUTORADIOBUTTON,
            pad + st->S(14), y, cw - st->S(28), st->S(24),
            hwnd, reinterpret_cast<HMENU>(static_cast<INT_PTR>(kIdRadioServer)), nullptr, nullptr);
        SendMessageW(st->radio_srv, WM_SETFONT, reinterpret_cast<WPARAM>(st->font_body), TRUE);
        SendMessageW((st->cfg.profile == "server") ? st->radio_srv : st->radio_ws, BM_SETCHECK,
                     BST_CHECKED, 0);
        y += st->S(32);
      } else {
        HWND lbl_desc = CreateWindowExW(
            0, L"STATIC",
            L"Startet sofort ohne Installation und ohne Administratorrechte. Der Support "
            L"erhält nur Zugriff auf Ihren Bildschirm, wenn Sie die Anfrage bestätigen.",
            WS_CHILD | WS_VISIBLE | SS_LEFT | SS_NOPREFIX,
            pad + st->S(14), y, cw - st->S(28), st->S(38),
            hwnd, nullptr, nullptr, nullptr);
        SendMessageW(lbl_desc, WM_SETFONT, reinterpret_cast<WPARAM>(st->font_body), TRUE);
        y += st->S(46);
      }

      st->progress = CreateWindowExW(
          0, PROGRESS_CLASSW, nullptr, WS_CHILD | WS_VISIBLE | PBS_SMOOTH,
          pad + st->S(14), y, cw - st->S(28), st->S(18),
          hwnd, reinterpret_cast<HMENU>(static_cast<INT_PTR>(kIdProgress)), nullptr, nullptr);
      SendMessageW(st->progress, PBM_SETRANGE, 0, MAKELPARAM(0, 100));
      SendMessageW(st->progress, PBM_SETPOS, 0, 0);
      y += st->S(26);

      const wchar_t* initial_status =
          st->config_valid
              ? (st->args.is_festzugang ? L"Bereit. Mit 1 Klick installieren & härten."
                                        : L"Bereit. Klicken Sie auf 'Fernwartung starten'.")
              : L"Bitte das mit dem Builder erzeugte Kundenpaket verwenden.";
      st->lbl_status = CreateWindowExW(
          0, L"STATIC", initial_status, WS_CHILD | WS_VISIBLE | SS_LEFT | SS_NOPREFIX,
          pad + st->S(14), y, cw - st->S(28), st->S(22),
          hwnd, reinterpret_cast<HMENU>(static_cast<INT_PTR>(kIdStatusText)), nullptr, nullptr);
      SendMessageW(st->lbl_status, WM_SETFONT, reinterpret_cast<WPARAM>(st->font_body), TRUE);
      y += st->S(30);

      if (st->args.is_festzugang) {
        st->edit_result = CreateWindowExW(
            WS_EX_CLIENTEDGE, L"EDIT",
            L"Nach Abschluss erscheinen hier RustDesk-ID und das 20-stellige Gerätepasswort.",
            WS_CHILD | WS_VISIBLE | ES_MULTILINE | ES_READONLY | ES_AUTOVSCROLL,
            pad + st->S(14), y, cw - st->S(28), st->S(82),
            hwnd, reinterpret_cast<HMENU>(static_cast<INT_PTR>(kIdResultBox)), nullptr, nullptr);
        SendMessageW(st->edit_result, WM_SETFONT, reinterpret_cast<WPARAM>(st->font_mono), TRUE);
        y += st->S(94);
      } else {
        y += st->S(10);
      }

      const int btn_y = y;
      const wchar_t* start_label =
          st->args.is_festzugang ? L"Jetzt einrichten (1-Klick)" : L"Fernwartung starten";
      st->btn_start = CreateWindowExW(
          0, L"BUTTON", start_label,
          WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_DEFPUSHBUTTON,
          pad + st->S(14), btn_y, st->S(180), st->S(34),
          hwnd, reinterpret_cast<HMENU>(static_cast<INT_PTR>(kIdStartBtn)), nullptr, nullptr);
      SendMessageW(st->btn_start, WM_SETFONT, reinterpret_cast<WPARAM>(st->font_bold), TRUE);
      EnableWindow(st->btn_start, st->config_valid ? TRUE : FALSE);

      if (st->args.is_festzugang) {
        st->btn_copy = CreateWindowExW(
            0, L"BUTTON", L"Daten kopieren", WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_PUSHBUTTON,
            pad + st->S(204), btn_y, st->S(116), st->S(34),
            hwnd, reinterpret_cast<HMENU>(static_cast<INT_PTR>(kIdCopyBtn)), nullptr, nullptr);
        SendMessageW(st->btn_copy, WM_SETFONT, reinterpret_cast<WPARAM>(st->font_body), TRUE);
        EnableWindow(st->btn_copy, FALSE);

        st->btn_save = CreateWindowExW(
            0, L"BUTTON", L"Speichern...", WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_PUSHBUTTON,
            pad + st->S(330), btn_y, st->S(104), st->S(34),
            hwnd, reinterpret_cast<HMENU>(static_cast<INT_PTR>(kIdSaveBtn)), nullptr, nullptr);
        SendMessageW(st->btn_save, WM_SETFONT, reinterpret_cast<WPARAM>(st->font_body), TRUE);
        EnableWindow(st->btn_save, FALSE);
      }

      st->btn_close = CreateWindowExW(
          0, L"BUTTON", L"Schließen", WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_PUSHBUTTON,
          pad + st->S(444), btn_y, st->S(94), st->S(34),
          hwnd, reinterpret_cast<HMENU>(static_cast<INT_PTR>(kIdCloseBtn)), nullptr, nullptr);
      SendMessageW(st->btn_close, WM_SETFONT, reinterpret_cast<WPARAM>(st->font_body), TRUE);

      const int footer_y = btn_y + st->S(64);
      st->lbl_notice = CreateWindowExW(
          0, L"STATIC",
          L"Wartungszentrale (Eigenentwicklung @Ralle1976, Apache-2.0) — nutzt den "
          L"unveränderten RustDesk-Client v1.5.3 (AGPL-3.0, SHA-256 geprüft).",
          WS_CHILD | WS_VISIBLE | SS_LEFT | SS_NOPREFIX,
          pad, footer_y, cw, st->S(36),
          hwnd, reinterpret_cast<HMENU>(static_cast<INT_PTR>(kIdNoticeText)), nullptr, nullptr);
      SendMessageW(st->lbl_notice, WM_SETFONT, reinterpret_cast<WPARAM>(st->font_small), TRUE);
      return 0;
    }

    case WM_PAINT: {
      PAINTSTRUCT ps;
      HDC hdc = BeginPaint(hwnd, &ps);
      RECT client{};
      GetClientRect(hwnd, &client);

      if (st) {
        FillRect(hdc, &client, st->bg_brush);

        RECT header{0, 0, client.right, st->S(68)};
        HBRUSH hbr = CreateSolidBrush(kColorHeader);
        FillRect(hdc, &header, hbr);
        DeleteObject(hbr);

        SetBkMode(hdc, TRANSPARENT);
        SetTextColor(hdc, RGB(255, 255, 255));
        HGDIOBJ old_font = SelectObject(hdc, st->font_title);
        RECT title_rc{st->S(22), st->S(12), client.right - st->S(22), st->S(38)};
        const wchar_t* title = st->args.is_festzugang
                                   ? L"Wartungszentrale — Festzugang einrichten (Variante 2)"
                                   : L"Wartungszentrale — Spontan-Fernwartung (Variante 1)";
        DrawTextW(hdc, title, -1, &title_rc, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);

        SelectObject(hdc, st->font_sub);
        SetTextColor(hdc, RGB(148, 163, 184));
        RECT sub_rc{st->S(22), st->S(38), client.right - st->S(22), st->S(58)};
        const wchar_t* sub = st->args.is_festzugang
                                 ? L"Ein-Klick-Setup ohne PowerShell-Skript | SHA-256 geprüft"
                                 : L"Schnellhilfe ohne Installation & ohne Admin-Rechte";
        DrawTextW(hdc, sub, -1, &sub_rc, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
        SelectObject(hdc, old_font);

        const int pad = st->S(22);
        const int card_top = st->S(78);
        const int card_bottom = client.bottom - st->S(60);
        RECT card{pad, card_top, client.right - pad, card_bottom};
        FillRect(hdc, &card, st->card_brush);
        HPEN pen = CreatePen(PS_SOLID, 1, kColorBorder);
        HGDIOBJ old_pen = SelectObject(hdc, pen);
        HGDIOBJ old_br = SelectObject(hdc, GetStockObject(NULL_BRUSH));
        Rectangle(hdc, card.left, card.top, card.right, card.bottom);
        SelectObject(hdc, old_br);
        SelectObject(hdc, old_pen);
        DeleteObject(pen);
      }

      EndPaint(hwnd, &ps);
      return 0;
    }

    case WM_CTLCOLORSTATIC: {
      HDC hdc = reinterpret_cast<HDC>(wParam);
      HWND ctrl = reinterpret_cast<HWND>(lParam);
      if (!st) break;
      const int id = GetDlgCtrlID(ctrl);
      if (id == kIdNoticeText) {
        SetBkColor(hdc, kColorBg);
        SetTextColor(hdc, kColorMuted);
        return reinterpret_cast<LRESULT>(st->bg_brush);
      }
      if (id == kIdResultBox) {
        SetBkColor(hdc, kColorBg);
        SetTextColor(hdc, kColorText);
        return reinterpret_cast<LRESULT>(st->bg_brush);
      }
      SetBkColor(hdc, kColorCard);
      if (id == kIdStatusText && st->finished) {
        SetTextColor(hdc, st->config_error.empty() ? kColorSuccess : kColorDanger);
      } else {
        SetTextColor(hdc, kColorText);
      }
      return reinterpret_cast<LRESULT>(st->card_brush);
    }

    case WM_CTLCOLORBTN: {
      if (!st) break;
      HDC hdc = reinterpret_cast<HDC>(wParam);
      SetBkColor(hdc, kColorCard);
      return reinterpret_cast<LRESULT>(st->card_brush);
    }

    case WM_APP_PROGRESS: {
      std::unique_ptr<ProgressMsg> p(reinterpret_cast<ProgressMsg*>(lParam));
      if (st && p) {
        SendMessageW(st->progress, PBM_SETPOS, static_cast<WPARAM>(p->percent), 0);
        set_ctrl_text(st->lbl_status, p->text);
      }
      return 0;
    }

    case WM_APP_DONE: {
      std::unique_ptr<DoneMsg> d(reinterpret_cast<DoneMsg*>(lParam));
      if (!st || !d) return 0;
      st->running = false;
      st->finished = true;

      if (st->args.is_festzugang) {
        st->last_festzugang = d->festzugang;
        if (d->ok) {
          st->config_error.clear();
          SendMessageW(st->progress, PBM_SETPOS, 100, 0);
          set_ctrl_text(st->lbl_status, "Einrichtung abgeschlossen.");
          set_ctrl_text(st->edit_result, build_credentials_display(d->festzugang));
          EnableWindow(st->btn_copy, TRUE);
          EnableWindow(st->btn_save, TRUE);
        } else {
          st->config_error = d->festzugang.error;
          set_ctrl_text(st->lbl_status, "Fehler: " + d->festzugang.error);
          if (!d->festzugang.permanent_password.empty()) {
            set_ctrl_text(st->edit_result, build_credentials_display(d->festzugang));
            EnableWindow(st->btn_copy, TRUE);
            EnableWindow(st->btn_save, TRUE);
          }
          EnableWindow(st->btn_start, TRUE);
        }
      } else {
        if (d->ok) {
          st->config_error.clear();
          SendMessageW(st->progress, PBM_SETPOS, 100, 0);
          set_ctrl_text(st->lbl_status, "Spontan-Fernwartung wurde gestartet.");
        } else {
          st->config_error = d->spontan.error;
          set_ctrl_text(st->lbl_status, "Fehler: " + d->spontan.error);
          EnableWindow(st->btn_start, TRUE);
        }
      }
      InvalidateRect(st->lbl_status, nullptr, TRUE);
      return 0;
    }

    case WM_COMMAND: {
      const int id = LOWORD(wParam);
      if (!st) break;
      if (id == kIdStartBtn) {
        start_worker_thread(st);
        return 0;
      }
      if (id == kIdCloseBtn) {
        DestroyWindow(hwnd);
        return 0;
      }
      if (id == kIdCopyBtn && !st->last_festzugang.permanent_password.empty()) {
        copy_text_to_clipboard(hwnd, build_credentials_display(st->last_festzugang));
        set_ctrl_text(st->lbl_status, "ID & Passwort in die Zwischenablage kopiert.");
        return 0;
      }
      if (id == kIdSaveBtn && !st->last_festzugang.permanent_password.empty()) {
        wchar_t exe_buf[MAX_PATH]{};
        GetModuleFileNameW(nullptr, exe_buf, MAX_PATH);
        std::filesystem::path target =
            std::filesystem::path(exe_buf).parent_path() / L"new-device.txt";
        std::string err;
        if (write_restricted_credentials_file(target, st->last_festzugang, err)) {
          set_ctrl_text(st->lbl_status,
                        "Gespeichert (geschützte Rechte): " + wide_to_utf8(target.filename().wstring()));
        } else {
          set_ctrl_text(st->lbl_status, "Speichern fehlgeschlagen: " + err);
        }
        return 0;
      }
      break;
    }

    case WM_DESTROY: {
      if (st) {
        if (st->bg_brush) DeleteObject(st->bg_brush);
        if (st->card_brush) DeleteObject(st->card_brush);
        if (st->font_title) DeleteObject(st->font_title);
        if (st->font_sub) DeleteObject(st->font_sub);
        if (st->font_body) DeleteObject(st->font_body);
        if (st->font_bold) DeleteObject(st->font_bold);
        if (st->font_mono) DeleteObject(st->font_mono);
        if (st->font_small) DeleteObject(st->font_small);
      }
      PostQuitMessage(0);
      return 0;
    }
  }
  return DefWindowProcW(hwnd, msg, wParam, lParam);
}

}  // namespace

UiLaunchArgs parse_cli_args(int argc, wchar_t** argv, bool is_festzugang_default) {
  UiLaunchArgs args;
  args.is_festzugang = is_festzugang_default;
  for (int i = 1; i < argc; ++i) {
    const std::string a = wide_to_utf8(argv[i]);
    if (a == "--dry-run") {
      args.dry_run = true;
    } else if (a == "--config-file" && i + 1 < argc) {
      args.config_file = wide_to_utf8(argv[++i]);
    } else if (a == "--render-proof" && i + 1 < argc) {
      args.render_proof_path = wide_to_utf8(argv[++i]);
    }
  }
  return args;
}

int run_oneclick_gui(const UiLaunchArgs& args) {
  INITCOMMONCONTROLSEX icc{sizeof(icc), ICC_PROGRESS_CLASS | ICC_STANDARD_CLASSES};
  InitCommonControlsEx(&icc);

  auto state = std::make_unique<WindowState>();
  state->args = args;

  std::string err;
  bool loaded = false;
  if (!args.config_file.empty()) {
    loaded = load_config_from_file(utf8_to_wide(args.config_file), state->cfg, err);
  } else {
    loaded = load_config_from_module(state->cfg, err);
  }
  if (loaded) {
    state->cfg.mode = args.is_festzugang ? "festzugang" : "spontan";
    state->config_valid = validate_config(state->cfg, err);
  }
  state->config_error = state->config_valid ? "" : err;

  // Headless dry-run check without opening window if neither GUI nor render proof is requested
  if (args.dry_run && args.render_proof_path.empty()) {
    if (!state->config_valid) return 2;
    if (args.is_festzugang) {
      return run_festzugang_workflow(state->cfg, true, nullptr).ok ? 0 : 1;
    }
    return run_spontan_workflow(state->cfg, true, nullptr).ok ? 0 : 1;
  }

  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = MainWndProc;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
  wc.hIcon = LoadIconW(nullptr, IDI_APPLICATION);
  wc.lpszClassName = L"WartungOneClickWindow";
  RegisterClassExW(&wc);

  const UINT sys_dpi = GetDpiForSystem();
  const int w = MulDiv(596, static_cast<int>(sys_dpi ? sys_dpi : 96), 96);
  const int h = MulDiv(args.is_festzugang ? 452 : 350, static_cast<int>(sys_dpi ? sys_dpi : 96), 96);

  const DWORD style = WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX;
  RECT wr{0, 0, w, h};
  AdjustWindowRectEx(&wr, style, FALSE, 0);

  const wchar_t* caption =
      args.is_festzugang ? L"Wartungszentrale Festzugang (RustDesk Host)"
                         : L"Wartungszentrale Spontan-Fernwartung";

  HWND hwnd = CreateWindowExW(0, wc.lpszClassName, caption, style, CW_USEDEFAULT, CW_USEDEFAULT,
                              wr.right - wr.left, wr.bottom - wr.top, nullptr, nullptr,
                              wc.hInstance, state.get());
  if (!hwnd) return 3;

  ShowWindow(hwnd, SW_SHOW);
  UpdateWindow(hwnd);
  RedrawWindow(hwnd, nullptr, nullptr, RDW_INVALIDATE | RDW_UPDATENOW | RDW_ALLCHILDREN);

  if (!args.render_proof_path.empty()) {
    // Allow initial paint cycle to flush cleanly before capturing screenshot
    MSG pmsg{};
    while (PeekMessageW(&pmsg, nullptr, 0, 0, PM_REMOVE)) {
      TranslateMessage(&pmsg);
      DispatchMessageW(&pmsg);
    }
    const bool ok = save_window_proof_png(hwnd, utf8_to_wide(args.render_proof_path));
    DestroyWindow(hwnd);
    return ok ? 0 : 4;
  }

  MSG msg{};
  while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
    if (!IsDialogMessageW(hwnd, &msg)) {
      TranslateMessage(&msg);
      DispatchMessageW(&msg);
    }
  }
  return static_cast<int>(msg.wParam);
}

}  // namespace wartung
