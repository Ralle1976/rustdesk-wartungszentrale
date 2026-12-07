#include "core/config_payload.h"
#include "core/crypto_utils.h"
#include "core/rustdesk_ops.h"

#include <windows.h>

#include <cassert>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <set>
#include <string>

namespace {

int g_checks = 0;

void check(bool cond, const char* label) {
  ++g_checks;
  if (!cond) {
    std::cerr << "FAIL: " << label << "\n";
    std::exit(1);
  }
}

}  // namespace

int main(int argc, char** argv) {
  // 1. SHA-256 standard test vectors
  {
    const std::string empty_hash = wartung::sha256_bytes(nullptr, 0);
    check(empty_hash == "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
          "sha256 empty vector");

    const std::string abc = "abc";
    const std::string abc_hash =
        wartung::sha256_bytes(reinterpret_cast<const std::uint8_t*>(abc.data()), abc.size());
    check(abc_hash == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
          "sha256 abc vector");

    const auto tmp = std::filesystem::temp_directory_path() / "wz_sha_test.bin";
    {
      std::ofstream f(tmp, std::ios::binary | std::ios::trunc);
      f << "abc";
    }
    std::string fhex, ferr;
    check(wartung::sha256_file(tmp, fhex, ferr), "sha256_file succeeds");
    check(fhex == abc_hash, "sha256_file matches bytes vector");
    std::filesystem::remove(tmp);
  }

  // 2. Unbiased CNG password generation
  {
    std::string pw1, pw2, err;
    check(wartung::generate_permanent_password(20, pw1, err), "generate password 1");
    check(wartung::generate_permanent_password(20, pw2, err), "generate password 2");
    check(pw1.size() == 20 && pw2.size() == 20, "password length 20");
    check(pw1 != pw2, "two generated passwords differ");
    check(!wartung::generate_permanent_password(8, pw1, err), "reject short password <16");
    const std::string allowed =
        "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#%+-=";
    for (char c : pw1) {
      check(allowed.find(c) != std::string::npos, "password uses allowed alphabet");
    }
  }

  // 3. Config JSON roundtrip & validation fail-closed checks
  {
    wartung::OneClickConfig cfg;
    cfg.mode = "festzugang";
    cfg.profile = "server";
    cfg.server = "wartung.example.com:21126";
    cfg.relay_server = "wartung.example.com:21127";
    cfg.api_server = "https://intern-api.example.com";
    cfg.key = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
    cfg.operator_name = "Test GmbH";
    cfg.enrollment_url = "https://console.example.com/api/enroll";
    cfg.enrollment_token = "tok-123";

    std::string err;
    check(wartung::validate_config(cfg, err), "valid config passes");

    const std::string json = wartung::serialize_config_json(cfg);
    wartung::OneClickConfig parsed;
    check(wartung::parse_config_json(json, parsed, err), "json roundtrip parse");
    check(parsed.mode == cfg.mode && parsed.profile == cfg.profile &&
              parsed.server == cfg.server && parsed.relay_server == cfg.relay_server &&
              parsed.api_server == cfg.api_server && parsed.key == cfg.key &&
              parsed.operator_name == cfg.operator_name &&
              parsed.enrollment_url == cfg.enrollment_url,
          "json roundtrip preserves fields");

    wartung::OneClickConfig bad = cfg;
    bad.server = "__RUSTDESK_SERVER__";
    check(!wartung::validate_config(bad, err), "rejects unresolved server placeholder");

    bad = cfg;
    bad.server = "evil.example.com,key=override";
    check(!wartung::validate_config(bad, err), "rejects comma injection in server");

    bad = cfg;
    bad.key = "too-short";
    check(!wartung::validate_config(bad, err), "rejects invalid public key length");

    bad = cfg;
    bad.enrollment_url = "http://insecure.example.com/api";
    check(!wartung::validate_config(bad, err), "rejects non-HTTPS enrollment URL");

    bad = cfg;
    bad.api_server = "http://insecure.example.com";
    check(!wartung::validate_config(bad, err), "rejects non-HTTPS api_server");

    bad = cfg;
    bad.relay_server = "bad relay,host";
    check(!wartung::validate_config(bad, err), "rejects invalid relay_server");

    bad = cfg;
    bad.mode = "unknown";
    check(!wartung::validate_config(bad, err), "rejects unknown mode");
  }

  // 4. Spontan filename encoding matches RustDesk URL_SAFE base64 contract even when key has '/' and '+'
  {
    const std::string key_with_slash = "AB+CD/EF0123456789+/abcdefghijklmnopqrstuvw=";
    const std::string fname = wartung::encode_spontan_filename(
        "wartung.example.com:21126", key_with_slash, "wartung.example.com:21127", "https://api.example.com");
    check(fname.rfind("rustdesk--", 0) == 0, "spontan filename starts with rustdesk--");
    check(fname.find(".exe") == fname.size() - 4, "spontan filename ends with .exe");
    check(fname.find('/') == std::string::npos && fname.find('+') == std::string::npos,
          "spontan filename is NTFS-safe without '/' or '+'");
  }

  // 5. Win32 argument quoting & RustDesk refusal detection
  {
    check(wartung::quote_win32_arg(L"plain") == L"plain", "plain arg unquoted");
    check(wartung::quote_win32_arg(L"a b") == L"\"a b\"", "space arg quoted");
    check(wartung::quote_win32_arg(L"") == L"\"\"", "empty arg quoted");
    check(wartung::is_rustdesk_error_output("Administrative privileges required!"),
          "detects required! refusal");
    check(wartung::is_rustdesk_error_output("Settings are disabled!"), "detects disabled! refusal");
    check(!wartung::is_rustdesk_error_output("Done!"), "accepts Done!");
  }

  // 6. Dry-run workflows for Variante 1 (Spontan) and Variante 2 (Festzugang)
  {
    wartung::OneClickConfig cfg;
    cfg.server = "wartung.example.com";
    cfg.key = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
    const auto sp = wartung::run_spontan_workflow(cfg, true, nullptr);
    check(sp.ok, "spontan dry-run ok");
    check(!sp.staged_exe.empty(), "spontan dry-run returns staged filename");

    cfg.profile = "workstation";
    const auto fz = wartung::run_festzugang_workflow(cfg, true, nullptr);
    check(fz.ok && fz.permanent_password.size() == 20, "festzugang dry-run generates 20-char pw");
  }

  // 7. End-to-end wartung-pack PE resource injection + dry-run execution (if paths passed)
  if (argc >= 3) {
    const std::filesystem::path stub_exe = argv[1];
    const std::filesystem::path packer_exe = argv[2];
    const auto work = std::filesystem::temp_directory_path() / "wz_pack_test";
    std::filesystem::create_directories(work);
    const auto cfg_file = work / "cfg.json";
    const auto out_exe = work / "Packed-Spontan.exe";

    wartung::OneClickConfig cfg;
    cfg.mode = "spontan";
    cfg.server = "wartung.example.com";
    cfg.key = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
    {
      std::ofstream out(cfg_file, std::ios::binary | std::ios::trunc);
      out << wartung::serialize_config_json(cfg);
    }

    const auto pack_res = wartung::run_process_hidden(
        packer_exe, {"--template", wartung::wide_to_utf8(stub_exe.wstring()),
                     "--config", wartung::wide_to_utf8(cfg_file.wstring()),
                     "--out", wartung::wide_to_utf8(out_exe.wstring())});
    check(pack_res.launch_ok && pack_res.exit_code == 0, "wartung-pack exits 0");
    check(std::filesystem::exists(out_exe), "packed exe created");

    const auto run_res = wartung::run_process_hidden(out_exe, {"--dry-run"});
    check(run_res.launch_ok && run_res.exit_code == 0, "packed exe --dry-run passes");
    std::error_code ec;
    std::filesystem::remove_all(work, ec);
  }

  std::cout << "ALL_OK (" << g_checks << " checks passed)\n";
  return 0;
}
