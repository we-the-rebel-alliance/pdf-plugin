import unittest

from scripts.check_native_cli import check_cli


TARGET = "aarch64-unknown-linux-musl"
HEADERS = "  Machine:  AArch64\n  LOAD  0x0000\n"
TREE = "reader-cli v1.9.14\nreader-core v0.1.0\nreader-plugins v0.1.0\nnaga v30.0.0\n"
DIAGNOSTICS = b"https://github.com/gfx-rs/wgpu/issues/\0wgpu_mesh_shader\0wgpu_ray_query"


class NativeCliTest(unittest.TestCase):
    def test_shader_parser_messages_are_valid_in_a_headless_cli(self):
        check_cli(TARGET, HEADERS, TREE, DIAGNOSTICS)

    def test_runtime_markers_are_rejected_even_with_large_trailing_output(self):
        for marker in (b"wgpu_core", b"wgpu_hal", b"rune_gpu", b"wgpu::"):
            with self.subTest(marker=marker), self.assertRaisesRegex(ValueError, "runtime marker"):
                check_cli(TARGET, HEADERS, TREE, DIAGNOSTICS + marker + b"x" * 200_000)

    def test_gpu_packages_are_rejected_even_in_a_stripped_binary(self):
        for package in ("wgpu", "wgpu-core", "wgpu-hal", "rune-gpu"):
            with self.subTest(package=package), self.assertRaisesRegex(ValueError, "GPU dependency"):
                check_cli(TARGET, HEADERS, TREE + package + " v1.0.0\n", DIAGNOSTICS)

    def test_wrong_target_dynamic_linkage_and_missing_evidence_are_rejected(self):
        for headers in ("", "Machine: AArch64", HEADERS.replace("AArch64", "X86-64"),
                        HEADERS + "  INTERP  0x0001", HEADERS + "  (NEEDED) libc.so"):
            with self.subTest(headers=headers), self.assertRaises(ValueError):
                check_cli(TARGET, headers, TREE, DIAGNOSTICS)
        with self.assertRaisesRegex(ValueError, "dependency tree"):
            check_cli(TARGET, HEADERS, "", DIAGNOSTICS)
