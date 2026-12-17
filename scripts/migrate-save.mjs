#!/usr/bin/env node
// WorldLoom 1.89.0 five-step safe save migration CLI (zero external dependencies).
// Never prints chat message bodies, swipes, or secrets/tokens.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const USAGE = `世界织机（WorldLoom）1.89.0 聊天存档安全迁移工具

用法：
  node scripts/migrate-save.mjs --scan <chat.jsonl> [--json]
  node scripts/migrate-save.mjs --diff <chat.jsonl> [--json]
  node scripts/migrate-save.mjs --apply <chat.jsonl> --backup-dir <dir> [--json]
  node scripts/migrate-save.mjs --rollback <backup-dir> <chat.jsonl> [--json]

说明：
  --scan      只读完整性扫描（0 写入）。
  --diff      只读干跑迁移，输出摘要与前 30 条明细（0 写入）。
  --apply     先备份并校验 SHA-256，再原子写入迁移结果；无变更时不写盘。
  --rollback  先校验备份目录 SHA256SUMS.txt，再原子恢复原存档并复核哈希。
  --json      以纯 JSON 格式输出摘要（默认输出中文大白话摘要）。
`;

function sha256Buf(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function fail(message, code = 1) {
  console.error(`错误：${message}`);
  process.exit(code);
}

function parseArgs(argv) {
  let mode = '';
  let chatPath = '';
  let backupDir = '';
  let json = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      return { mode: 'help' };
    }
    if (arg === '--json') {
      json = true;
      continue;
    }
    if (arg === '--scan' || arg === '--diff' || arg === '--apply') {
      if (mode) fail(`不能同时指定多个操作模式（已指定 --${mode}）。`);
      mode = arg.slice(2);
      chatPath = argv[++i] || '';
      if (!chatPath || chatPath.startsWith('--')) fail(`${arg} 缺少 <chat.jsonl> 路径参数。`);
      continue;
    }
    if (arg === '--backup-dir') {
      backupDir = argv[++i] || '';
      if (!backupDir || backupDir.startsWith('--')) fail('--backup-dir 缺少 <dir> 路径参数。');
      continue;
    }
    if (arg === '--rollback') {
      if (mode) fail(`不能同时指定多个操作模式（已指定 --${mode}）。`);
      mode = 'rollback';
      backupDir = argv[++i] || '';
      chatPath = argv[++i] || '';
      if (!backupDir || backupDir.startsWith('--') || !chatPath || chatPath.startsWith('--')) {
        fail('--rollback 需要两个参数：<backup-dir> <chat.jsonl>。');
      }
      continue;
    }
    fail(`无法识别的参数：${arg}`);
  }

  if (!mode) fail('请指定操作模式（--scan / --diff / --apply / --rollback），或使用 --help 查看用法。');
  if (mode === 'apply' && !backupDir) {
    fail('--apply 必须同时提供 --backup-dir <dir> 以确保安全备份。');
  }
  return { mode, chatPath: resolve(chatPath), backupDir: backupDir ? resolve(backupDir) : '', json };
}

async function loadCore() {
  const override = process.env.WORLDLOOM_CORE_MODULE;
  const targetUrl = override
    ? pathToFileURL(resolve(override))
    : new URL('../dist/canon-core.mjs', import.meta.url);
  if (override && !existsSync(resolve(override))) {
    fail('未找到核心模块，请先运行 npm run build。');
  }
  if (!override && !existsSync(targetUrl)) {
    fail('未找到已构建的核心模块 dist/canon-core.mjs，请先运行 npm run build。');
  }
  let mod;
  try {
    mod = await import(targetUrl.href);
  } catch (err) {
    fail(`加载核心模块失败（${err instanceof Error ? err.message : String(err)}），请先运行 npm run build。`);
  }
  if (typeof mod?.scanCampaignIntegrity !== 'function' || typeof mod?.migrateCampaign189 !== 'function') {
    fail('核心模块缺少 1.89.0 迁移导出，请先运行 npm run build。');
  }
  return mod;
}

function splitJsonlHeader(buf) {
  const nl = buf.indexOf(0x0a);
  if (nl === -1) {
    const headerBuf = buf.length > 0 && buf[buf.length - 1] === 0x0d ? buf.subarray(0, buf.length - 1) : buf;
    const bodyBuf = buf.length > 0 && buf[buf.length - 1] === 0x0d ? buf.subarray(buf.length - 1) : Buffer.alloc(0);
    return { headerBuf, bodyBuf };
  }
  const hasCr = nl > 0 && buf[nl - 1] === 0x0d;
  const headerBuf = buf.subarray(0, hasCr ? nl - 1 : nl);
  const bodyBuf = buf.subarray(hasCr ? nl - 1 : nl);
  return { headerBuf, bodyBuf };
}

function countNonEmptyLines(buf) {
  const text = buf.toString('utf8');
  let count = 0;
  for (const line of text.split(/\r?\n/)) {
    if (line.length > 0) count++;
  }
  return count;
}

function readChatJsonl(chatPath) {
  if (!existsSync(chatPath)) fail(`找不到存档文件：${chatPath}`);
  const st = statSync(chatPath);
  if (!st.isFile()) fail(`目标路径不是普通文件：${chatPath}`);
  const rawBuf = readFileSync(chatPath);
  if (rawBuf.length === 0) fail(`存档文件为空：${chatPath}`);
  const { headerBuf, bodyBuf } = splitJsonlHeader(rawBuf);
  let header;
  try {
    header = JSON.parse(headerBuf.toString('utf8'));
  } catch (err) {
    fail(`存档首行 JSON 解析失败：${err instanceof Error ? err.message : String(err)}`);
  }
  if (!header || typeof header !== 'object' || Array.isArray(header)) {
    fail('存档首行不是有效的 JSON 对象。');
  }
  return {
    rawBuf,
    bodyBuf,
    header,
    sha256: sha256Buf(rawBuf),
    bytes: rawBuf.length,
    lines: countNonEmptyLines(rawBuf),
  };
}

function emit(json, payload, textLines) {
  if (json) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log(textLines.join('\n'));
  }
}

function formatCounts(report) {
  const c = report.counts;
  const kinds = Object.entries(c.storyKinds)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${k}=${n}`)
    .join(', ');
  return [
    `  原作参考：${c.originalLine}（${kinds || '无'}）`,
    `  主线顺位：${c.originalOrder} 幕 | 独立支线：${c.sideLines} 条`,
    `  人工标记：${c.alignmentMarks} 条 | AI 核对：${c.alignmentReview} 条`,
    `  完整性：${report.ok ? '通过' : '存在问题'}（错误 ${report.errorCount}，警告 ${report.warningCount}）`,
  ];
}

function removeIfExists(filePath) {
  try {
    if (existsSync(filePath)) unlinkSync(filePath);
  } catch {
    // Best-effort cleanup of temp file.
  }
}

function runRollback(backupDir, chatPath, json) {
  const backupFile = join(backupDir, 'original.jsonl');
  const sumsFile = join(backupDir, 'SHA256SUMS.txt');
  if (!existsSync(backupFile)) fail(`备份文件不存在：${backupFile}`);
  if (!existsSync(sumsFile)) fail(`校验文件不存在：${sumsFile}`);

  const sumsText = readFileSync(sumsFile, 'utf8');
  let expected = '';
  for (const line of sumsText.split(/\r?\n/)) {
    const m = /^([a-fA-F0-9]{64})\s+[*]?(.+)$/.exec(line.trim());
    if (m && m[2].trim() === 'original.jsonl') {
      expected = m[1].toLowerCase();
      break;
    }
  }
  if (!expected) fail('SHA256SUMS.txt 中未找到 original.jsonl 的有效 SHA-256 记录。');

  const backupBuf = readFileSync(backupFile);
  const actual = sha256Buf(backupBuf);
  if (actual !== expected) {
    fail(`备份文件 SHA-256 校验失败（期望 ${expected}，实际 ${actual}），已中止回滚。`);
  }

  const tmpPath = `${chatPath}.tmp`;
  try {
    writeFileSync(tmpPath, backupBuf);
    const tmpHash = sha256Buf(readFileSync(tmpPath));
    if (tmpHash !== expected) {
      throw new Error('临时恢复文件哈希不一致');
    }
    renameSync(tmpPath, chatPath);
  } catch (err) {
    removeIfExists(tmpPath);
    fail(`回滚写入失败：${err instanceof Error ? err.message : String(err)}`);
  }

  const restoredHash = sha256Buf(readFileSync(chatPath));
  if (restoredHash !== expected) {
    fail(`回滚后复核 SHA-256 不一致（期望 ${expected}，实际 ${restoredHash}）。`);
  }

  const payload = {
    mode: 'rollback',
    ok: true,
    backupDir,
    chatPath,
    bytes: backupBuf.length,
    sha256: restoredHash,
  };
  emit(json, payload, [
    '回滚完成且 SHA-256 复核一致。',
    `  备份目录：${backupDir}`,
    `  目标存档：${chatPath}`,
    `  文件大小：${backupBuf.length} B`,
    `  SHA-256：${restoredHash}`,
  ]);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.mode === 'help') {
    console.log(USAGE.trimEnd());
    return;
  }
  if (args.mode === 'rollback') {
    runRollback(args.backupDir, args.chatPath, args.json);
    return;
  }

  const { scanCampaignIntegrity, migrateCampaign189 } = await loadCore();
  const chat = readChatJsonl(args.chatPath);
  const ce = chat.header?.chat_metadata?.canonEngine;
  if (!ce || typeof ce !== 'object') {
    emit(
      args.json,
      { mode: args.mode, enabled: false, changed: false, chatPath: args.chatPath, sha256: chat.sha256, lines: chat.lines, message: '该聊天存档未启用世界织机，无需迁移。' },
      [
        `文件：${args.chatPath}`,
        `大小：${chat.bytes} B | 非空行：${chat.lines} | SHA-256：${chat.sha256}`,
        '该聊天存档未启用世界织机，无需迁移。',
      ],
    );
    return;
  }

  if (args.mode === 'scan') {
    const integrity = scanCampaignIntegrity(ce);
    const payload = {
      mode: 'scan',
      chatPath: args.chatPath,
      bytes: chat.bytes,
      lines: chat.lines,
      sha256: chat.sha256,
      engineVersion: ce.engineVersion ?? null,
      originalVersion: ce.originalVersion ?? null,
      originalReviewVersion: ce.originalReviewVersion ?? null,
      integrity,
    };
    const issueLines = integrity.issues.slice(0, 30).map((it, idx) => `  ${idx + 1}. [${it.severity}] ${it.code} @ ${it.path}: ${it.message}`);
    if (integrity.issues.length > 30) {
      issueLines.push(`  ... 其余 ${integrity.issues.length - 30} 条问题已省略`);
    }
    emit(args.json, payload, [
      '=== 世界织机存档只读扫描 ===',
      `文件：${args.chatPath}`,
      `大小：${chat.bytes} B | 非空行：${chat.lines} | SHA-256：${chat.sha256}`,
      `版本：engine=${ce.engineVersion ?? '未记录'} | original=${ce.originalVersion ?? '未记录'} | review=${ce.originalReviewVersion ?? '未记录'}`,
      ...formatCounts(integrity),
      ...(issueLines.length ? ['问题明细：', ...issueLines] : ['未发现完整性问题。']),
    ]);
    return;
  }

  const result = migrateCampaign189(ce);
  const { report, next, changed } = result;
  const previewChanges = report.changes.slice(0, 30);

  if (args.mode === 'diff') {
    const payload = {
      mode: 'diff',
      chatPath: args.chatPath,
      sha256: chat.sha256,
      changed,
      summary: report.summary,
      counts: report.counts,
      before: report.before,
      after: report.after,
      totalChanges: report.changes.length,
      changesPreview: previewChanges,
    };
    const detailLines = previewChanges.map(
      (ch, idx) => `  ${idx + 1}. [${ch.rule}]${ch.id ? ` ${ch.id}` : ''}${ch.title ? `「${ch.title}」` : ''} — ${ch.detail}`,
    );
    if (report.changes.length > 30) {
      detailLines.push(`  ... 其余 ${report.changes.length - 30} 条变更已省略`);
    }
    emit(args.json, payload, [
      '=== 世界织机存档迁移差异预览（只读干跑）===',
      `文件：${args.chatPath}`,
      `SHA-256：${chat.sha256}`,
      report.summary,
      '迁移前：',
      ...formatCounts(report.before),
      '迁移后：',
      ...formatCounts(report.after),
      ...(detailLines.length ? ['变更明细（最多显示前 30 条）：', ...detailLines] : ['无变更明细。']),
    ]);
    return;
  }

  // --apply
  if (!changed) {
    emit(
      args.json,
      { mode: 'apply', changed: false, written: false, chatPath: args.chatPath, sha256: chat.sha256, summary: report.summary },
      [
        `文件：${args.chatPath}`,
        report.summary,
        '无需写入，原文件保持未改动。',
      ],
    );
    return;
  }

  if (report.after.errorCount > report.before.errorCount) {
    fail(`迁移结果引入了新的完整性错误（${report.before.errorCount} → ${report.after.errorCount}），已中止写入。`);
  }

  const backupFile = join(args.backupDir, 'original.jsonl');
  const sumsFile = join(args.backupDir, 'SHA256SUMS.txt');
  if (existsSync(backupFile)) {
    fail(`备份目录已存在 original.jsonl，请指定新的 --backup-dir 以避免覆盖旧备份：${args.backupDir}`);
  }

  mkdirSync(args.backupDir, { recursive: true });
  writeFileSync(backupFile, chat.rawBuf);
  const backupHash = sha256Buf(readFileSync(backupFile));
  if (backupHash !== chat.sha256) {
    fail(`备份回读校验失败（期望 ${chat.sha256}，实际 ${backupHash}），已中止写入。`);
  }
  const sumsContent = `${chat.sha256}  original.jsonl\n`;
  writeFileSync(sumsFile, sumsContent, 'utf8');
  if (readFileSync(sumsFile, 'utf8') !== sumsContent) {
    fail('SHA256SUMS.txt 回读校验失败，已中止写入。');
  }

  const nextHeader = {
    ...chat.header,
    chat_metadata: {
      ...chat.header.chat_metadata,
      canonEngine: next,
    },
  };
  const nextHeaderBuf = Buffer.from(JSON.stringify(nextHeader), 'utf8');
  const nextBuf = Buffer.concat([nextHeaderBuf, chat.bodyBuf]);
  const expectedNextHash = sha256Buf(nextBuf);
  const tmpPath = `${args.chatPath}.tmp`;

  try {
    writeFileSync(tmpPath, nextBuf);
    const verifyBuf = readFileSync(tmpPath);
    if (sha256Buf(verifyBuf) !== expectedNextHash) {
      throw new Error('临时文件写入哈希校验失败');
    }
    const nextLines = countNonEmptyLines(verifyBuf);
    if (nextLines !== chat.lines) {
      throw new Error(`临时文件行数变化（${chat.lines} → ${nextLines}）`);
    }
    const split = splitJsonlHeader(verifyBuf);
    if (!split.bodyBuf.equals(chat.bodyBuf)) {
      throw new Error('临时文件正文区字节与原文件不一致');
    }
    const parsedHeader = JSON.parse(split.headerBuf.toString('utf8'));
    const verifyIntegrity = scanCampaignIntegrity(parsedHeader?.chat_metadata?.canonEngine);
    if (verifyIntegrity.errorCount > report.before.errorCount) {
      throw new Error(`临时文件完整性错误增加（${report.before.errorCount} → ${verifyIntegrity.errorCount}）`);
    }
    renameSync(tmpPath, args.chatPath);
  } catch (err) {
    removeIfExists(tmpPath);
    fail(`原子写入失败，原存档未受影响（备份位于 ${args.backupDir}）：${err instanceof Error ? err.message : String(err)}`);
  }

  const finalHash = sha256Buf(readFileSync(args.chatPath));
  if (finalHash !== expectedNextHash) {
    fail(`替换后复核哈希不一致（期望 ${expectedNextHash}，实际 ${finalHash}），请使用 --rollback 恢复。`);
  }

  const payload = {
    mode: 'apply',
    changed: true,
    written: true,
    chatPath: args.chatPath,
    backupDir: args.backupDir,
    beforeSha256: chat.sha256,
    afterSha256: finalHash,
    beforeBytes: chat.bytes,
    afterBytes: nextBuf.length,
    lines: chat.lines,
    summary: report.summary,
    counts: report.counts,
    totalChanges: report.changes.length,
  };
  emit(args.json, payload, [
    '=== 世界织机存档迁移完成 ===',
    `目标存档：${args.chatPath}`,
    `备份目录：${args.backupDir}（已生成并校验 original.jsonl 与 SHA256SUMS.txt）`,
    `迁移前：${chat.bytes} B | SHA-256：${chat.sha256}`,
    `迁移后：${nextBuf.length} B | SHA-256：${finalHash}`,
    report.summary,
    `如需回滚：node scripts/migrate-save.mjs --rollback "${args.backupDir}" "${args.chatPath}"`,
  ]);
}

main().catch((err) => {
  fail(err instanceof Error ? err.message : String(err));
});
