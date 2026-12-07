#pragma once

#include "core/config_payload.h"

#include <string>

namespace wartung {

struct UiLaunchArgs {
  bool is_festzugang = false;
  bool dry_run = false;
  std::string config_file;
  std::string render_proof_path;
};

UiLaunchArgs parse_cli_args(int argc, wchar_t** argv, bool is_festzugang_default);
int run_oneclick_gui(const UiLaunchArgs& args);

}  // namespace wartung
