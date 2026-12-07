#pragma once

#include "core/config_payload.h"

#include <filesystem>
#include <functional>
#include <string>
#include <vector>

namespace wartung {

using ProgressCallback = std::function<void(int percent, const std::string& status_text)>;

struct ProcessResult {
  int exit_code = -1;
  std::string output;
  bool launch_ok = false;
};

struct SpontanResult {
  bool ok = false;
  std::filesystem::path staged_exe;
  std::string error;
};

struct FestzugangResult {
  bool ok = false;
  std::string rustdesk_id;
  std::string permanent_password;
  std::string server;
  std::string profile;
  bool enrolled = false;
  std::string enrollment_note;
  std::string error;
};

std::wstring utf8_to_wide(const std::string& s);
std::string wide_to_utf8(const std::wstring& w);

std::wstring quote_win32_arg(const std::wstring& arg);
bool is_rustdesk_error_output(const std::string& text);
std::string encode_spontan_filename(const std::string& server,
                                    const std::string& key,
                                    const std::string& relay_server = "",
                                    const std::string& api_server = "");

ProcessResult run_process_hidden(const std::filesystem::path& exe,
                                 const std::vector<std::string>& args);

bool download_file_winhttp(const std::string& url,
                           const std::filesystem::path& dest_path,
                           const ProgressCallback& progress,
                           std::string& out_error);

bool stage_verified_rustdesk_binary(const OneClickConfig& cfg,
                                     const std::filesystem::path& dest_path,
                                     bool dry_run,
                                     const ProgressCallback& progress,
                                     std::string& out_error);

SpontanResult run_spontan_workflow(const OneClickConfig& cfg,
                                   bool dry_run,
                                   const ProgressCallback& progress);

FestzugangResult run_festzugang_workflow(const OneClickConfig& cfg,
                                         bool dry_run,
                                         const ProgressCallback& progress);

bool write_restricted_credentials_file(const std::filesystem::path& path,
                                       const FestzugangResult& res,
                                       std::string& out_error);

}  // namespace wartung
