#pragma once

#include <cstdint>
#include <filesystem>
#include <string>
#include <vector>

namespace wartung {

constexpr const char* kDefaultRustDeskVersion = "1.5.3";
constexpr const char* kDefaultRustDeskSha256 =
    "523ba0efbf62a21739961b62c7daaffb44d3da86139c546b364fd4e1333ed249";
constexpr const char* kDefaultRustDeskUrl =
    "https://github.com/rustdesk/rustdesk/releases/download/1.5.3/rustdesk-1.5.3-x86_64.exe";

constexpr const wchar_t* kConfigResourceName = L"WARTUNG_CFG";
constexpr const wchar_t* kBinaryResourceName = L"RUSTDESK_BIN";

struct OneClickConfig {
  std::string mode = "spontan";         // "spontan" | "festzugang"
  std::string profile = "workstation";  // "workstation" | "server"
  std::string server;
  std::string relay_server;
  std::string api_server;
  std::string key;
  std::string operator_name = "IT-Support";
  std::string enrollment_url;
  std::string enrollment_token;
  std::string rustdesk_version = kDefaultRustDeskVersion;
  std::string rustdesk_sha256 = kDefaultRustDeskSha256;
  std::string rustdesk_download_url = kDefaultRustDeskUrl;
};

std::string serialize_config_json(const OneClickConfig& cfg);
bool parse_config_json(const std::string& json_text, OneClickConfig& out_cfg, std::string& out_error);
bool validate_config(const OneClickConfig& cfg, std::string& out_error);

bool load_config_from_file(const std::filesystem::path& path, OneClickConfig& out_cfg, std::string& out_error);
bool load_config_from_module(OneClickConfig& out_cfg, std::string& out_error);
bool read_embedded_binary_from_module(std::vector<std::uint8_t>& out_bytes);

}  // namespace wartung
