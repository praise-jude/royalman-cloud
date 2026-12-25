<?php
/**
 * Plugin Name: Royalman Care
 * Description: Lets Royalman Cloud look after this website: better Google wording, a virus check and clean-up, AI Visibility (llms.txt, business details and questions for AI assistants) and off-site backups.
 * Version: 1.2.0
 * Author: Royalman Cloud
 * Author URI: https://royalmancloud.com
 * License: GPLv2 or later
 * Requires at least: 5.6
 * Requires PHP: 7.2
 */

// The plugin only ever calls out to Royalman Cloud and does a fixed list of jobs: set the home page's Google title and
// description, look for infected files, move them aside (never delete) and put back original WordPress files, and
// (AI Visibility) serve an llms.txt, print business details for AI (schema), show approved questions and answers, and
// let AI search tools read the site; and (off-site backups) make a copy of the website for Royalman Cloud to fetch.

if (!defined('ABSPATH')) exit;

define('ROYALMAN_CARE_VERSION', '1.2.0');
if (!defined('ROYALMAN_CARE_API')) define('ROYALMAN_CARE_API', 'https://royalmancloud.com/api/public/wp/sync');

/* ---------- talking to Royalman Cloud ---------- */

function royalman_care_sync($again = true) {
    $key = get_option('royalman_care_key');
    if (!$key) return 'No connection code yet.';
    $results = get_option('royalman_care_results', array());
    $quarantine = array();
    foreach (get_option('royalman_care_quarantine', array()) as $id => $q) $quarantine[] = array('id' => (string) $id, 'path' => $q['path'], 'at' => $q['at']);
    $refs = get_option('royalman_care_referrers', array());
    arsort($refs);
    $response = wp_remote_post(ROYALMAN_CARE_API, array(
        'timeout' => 30,
        'headers' => array('Content-Type' => 'application/json', 'X-Royalman-Key' => $key),
        'body' => wp_json_encode(array(
            'report' => array(
                'plugin' => ROYALMAN_CARE_VERSION,
                'wordpress' => get_bloginfo('version'),
                'php' => PHP_VERSION,
                'url' => home_url(),
                'hiddenFromGoogle' => !get_option('blog_public'),
                'seo' => get_option('royalman_care_seo', null),
                'scan' => get_option('royalman_care_scan', null),
                'quarantine' => array_slice($quarantine, -100),
                'referrers' => (object) array_slice($refs, 0, 30, true),
                'ai' => royalman_care_ai_state(),
                'backup' => get_option('royalman_care_backup', null),
            ),
            'results' => array_values($results),
        )),
    ));
    if (is_wp_error($response)) return 'Could not reach Royalman Cloud: ' . $response->get_error_message();
    $code = wp_remote_retrieve_response_code($response);
    if ($code === 401) return 'Royalman Cloud did not accept the connection code.';
    if ($code !== 200) return 'Royalman Cloud answered with error ' . $code . '.';
    delete_option('royalman_care_results');
    $body = json_decode(wp_remote_retrieve_body($response), true);
    $commands = isset($body['commands']) && is_array($body['commands']) ? $body['commands'] : array();
    if ($commands) {
        $done = array();
        foreach ($commands as $c) {
            $r = royalman_care_run($c);
            $done[] = array('id' => (string) $c['id'], 'ok' => $r === true, 'detail' => $r === true ? '' : (string) $r);
        }
        update_option('royalman_care_results', $done, false);
        if ($again) royalman_care_sync(false); // send the results back straight away
    }
    update_option('royalman_care_last', time(), false);
    return true;
}

// Returns true, or a sentence saying why not.
function royalman_care_run($c) {
    $args = isset($c['args']) && is_array($c['args']) ? $c['args'] : array();
    switch (isset($c['kind']) ? $c['kind'] : '') {
        case 'seo':
            update_option('royalman_care_seo', array(
                'title' => sanitize_text_field(isset($args['title']) ? $args['title'] : ''),
                'description' => sanitize_text_field(isset($args['description']) ? $args['description'] : ''),
            ));
            if (!empty($args['makeVisible'])) update_option('blog_public', 1);
            return true;
        case 'scan':
            royalman_care_scan();
            return true;
        case 'quarantine':
            return royalman_care_quarantine(isset($args['path']) ? (string) $args['path'] : '');
        case 'restore':
            return royalman_care_restore(isset($args['id']) ? (string) $args['id'] : '');
        case 'repair':
            return royalman_care_repair(isset($args['path']) ? (string) $args['path'] : '');
        case 'ai':
            return royalman_care_ai_set($args);
        case 'backup':
            return royalman_care_backup();
        case 'backup_done':
            return royalman_care_backup_forget(isset($args['id']) && preg_match('/^[a-z0-9]{24}$/', (string) $args['id']) ? (string) $args['id'] : 'none');
        default:
            return 'This version of the plugin does not know that job. Update the plugin.';
    }
}

/* ---------- better Google wording ---------- */

add_filter('pre_get_document_title', function ($title) {
    $seo = get_option('royalman_care_seo');
    return (is_front_page() && !empty($seo['title'])) ? esc_html($seo['title']) : $title;
}, 99);

add_action('wp_head', function () {
    $seo = get_option('royalman_care_seo');
    // Yoast and Rank Math write their own description; two would confuse Google.
    if (!is_front_page() || empty($seo['description']) || defined('WPSEO_VERSION') || class_exists('RankMath')) return;
    echo '<meta name="description" content="' . esc_attr($seo['description']) . '">' . "\n";
}, 1);

/* ---------- AI Visibility (GEO & AEO) ---------- */

// Only these names can be let in.
function royalman_care_ai_bots() { return array('OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot', 'Claude-SearchBot', 'Bingbot'); }

function royalman_care_ai_set($args) {
    $ai = get_option('royalman_care_ai', array());
    if (isset($args['llms'])) {
        $t = str_replace("\0", '', (string) $args['llms']);
        if (strlen($t) > 50000) return 'llms.txt is too long.';
        $ai['llms'] = $t;
    }
    if (isset($args['schema'])) {
        $data = is_array($args['schema']) ? $args['schema'] : json_decode((string) $args['schema'], true);
        if (!is_array($data) || empty($data['@type'])) return 'The business details were not valid.';
        $ai['schema'] = $data;
    }
    if (isset($args['faq'])) {
        $faq = array();
        foreach ((array) $args['faq'] as $f) {
            if (!is_array($f) || empty($f['q']) || empty($f['a'])) continue;
            $faq[] = array('q' => sanitize_text_field($f['q']), 'a' => sanitize_textarea_field($f['a']));
            if (count($faq) >= 12) break;
        }
        $ai['faq'] = $faq;
    }
    if (isset($args['allowBots'])) $ai['allowBots'] = array_values(array_intersect(royalman_care_ai_bots(), (array) $args['allowBots']));
    update_option('royalman_care_ai', $ai);
    return true;
}

function royalman_care_ai_state() {
    $ai = get_option('royalman_care_ai', array());
    return array(
        'llms' => !empty($ai['llms']),
        'schema' => !empty($ai['schema']),
        'faq' => isset($ai['faq']) ? count($ai['faq']) : 0,
        'allowBots' => !empty($ai['allowBots']),
        'robotsFile' => file_exists(ABSPATH . 'robots.txt'),
    );
}

// /llms.txt (a real llms.txt file on the server, if there is one, is served by the web server first).
add_action('init', function () {
    $path = isset($_SERVER['REQUEST_URI']) ? strtok((string) wp_unslash($_SERVER['REQUEST_URI']), '?') : '';
    if ($path !== '/llms.txt') return;
    $ai = get_option('royalman_care_ai', array());
    if (empty($ai['llms'])) return;
    header('Content-Type: text/plain; charset=utf-8');
    header('Cache-Control: public, max-age=3600');
    echo $ai['llms'];
    exit;
}, 0);

// Business details for AI on the home page. wp_json_encode writes "/" as "\/", so nothing in it can close the tag.
add_action('wp_head', function () {
    $ai = get_option('royalman_care_ai', array());
    if (!is_front_page() || empty($ai['schema'])) return;
    echo '<script type="application/ld+json">' . wp_json_encode($ai['schema']) . "</script>\n";
}, 2);

function royalman_care_faq_html() {
    $ai = get_option('royalman_care_ai', array());
    if (empty($ai['faq'])) return '';
    $html = '<section class="royalman-faq"><h2>' . esc_html__('Questions and answers') . '</h2>';
    $items = array();
    foreach ($ai['faq'] as $f) {
        $html .= '<h3>' . esc_html($f['q']) . '</h3><p>' . esc_html($f['a']) . '</p>';
        $items[] = array('@type' => 'Question', 'name' => $f['q'], 'acceptedAnswer' => array('@type' => 'Answer', 'text' => $f['a']));
    }
    $html .= '</section><script type="application/ld+json">' . wp_json_encode(array('@context' => 'https://schema.org', '@type' => 'FAQPage', 'mainEntity' => $items)) . '</script>';
    return $html;
}
// [royalman_faq] shows them wherever the owner puts it; otherwise they're added at the end of the home page.
add_shortcode('royalman_faq', 'royalman_care_faq_html');
add_filter('the_content', function ($content) {
    if (!is_front_page() || !in_the_loop() || !is_main_query() || has_shortcode($content, 'royalman_faq')) return $content;
    return $content . royalman_care_faq_html();
}, 20);

// Let AI search tools read the site (WordPress's own robots.txt; a real robots.txt file on the server can't be changed).
add_filter('robots_txt', function ($output, $public) {
    $ai = get_option('royalman_care_ai', array());
    if (empty($ai['allowBots'])) return $output;
    foreach ($ai['allowBots'] as $bot) $output = "User-agent: " . $bot . "\nAllow: /\n\n" . $output;
    return $output;
}, 99, 2);

/* ---------- who sends visitors (website names only, nothing about the visitor) ---------- */

add_action('template_redirect', function () {
    if (is_user_logged_in() || empty($_SERVER['HTTP_REFERER'])) return;
    $from = strtolower((string) wp_parse_url(wp_unslash($_SERVER['HTTP_REFERER']), PHP_URL_HOST));
    $from = preg_replace('/^www\./', '', $from);
    $own = preg_replace('/^www\./', '', strtolower((string) wp_parse_url(home_url(), PHP_URL_HOST)));
    if (!$from || $from === $own || !preg_match('/^[a-z0-9.-]{3,100}$/', $from)) return;
    $refs = get_option('royalman_care_referrers', array());
    if (!isset($refs[$from]) && count($refs) >= 200) return;
    $refs[$from] = isset($refs[$from]) ? $refs[$from] + 1 : 1;
    update_option('royalman_care_referrers', $refs, false);
});

/* ---------- virus check ---------- */

function royalman_care_rel($path) {
    $root = wp_normalize_path(ABSPATH);
    $path = wp_normalize_path($path);
    return strpos($path, $root) === 0 ? substr($path, strlen($root)) : null;
}

function royalman_care_files($dir) {
    if (!is_dir($dir)) return array();
    return new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::LEAVES_ONLY, RecursiveIteratorIterator::CATCH_GET_CHILD);
}

function royalman_care_is_php($name) {
    return (bool) preg_match('/\.(php\d?|phtml|phar)$/i', $name);
}

function royalman_care_checksums() {
    require_once ABSPATH . 'wp-admin/includes/update.php';
    global $wp_local_package;
    $version = get_bloginfo('version');
    $sums = get_core_checksums($version, $wp_local_package ? $wp_local_package : 'en_US');
    return is_array($sums) ? $sums : null;
}

function royalman_care_scan() {
    if (function_exists('set_time_limit')) @set_time_limit(300);
    $found = array();
    $count = 0;
    $add = function ($path, $type, $why) use (&$found) {
        $rel = royalman_care_rel($path);
        if ($rel !== null && count($found) < 200 && !isset($found[$rel])) $found[$rel] = array('path' => $rel, 'type' => $type, 'why' => $why);
    };
    $sums = royalman_care_checksums();
    if ($sums) {
        foreach ($sums as $file => $md5) {
            if (strpos($file, 'wp-content/') === 0) continue;
            if (is_file(ABSPATH . $file) && md5_file(ABSPATH . $file) !== $md5) $add(ABSPATH . $file, 'changed', 'A WordPress file has been changed');
        }
        foreach (array('wp-admin', 'wp-includes') as $folder) {
            foreach (royalman_care_files(ABSPATH . $folder) as $f) {
                $count++;
                $rel = royalman_care_rel($f->getPathname());
                if ($rel !== null && royalman_care_is_php($rel) && !isset($sums[$rel])) $add($f->getPathname(), 'extra', 'A file that is not part of WordPress is hiding in a WordPress folder');
            }
        }
    }
    $uploads = wp_upload_dir(null, false);
    foreach (royalman_care_files($uploads['basedir']) as $f) {
        $count++;
        if (!royalman_care_is_php($f->getFilename())) continue;
        $code = (string) @file_get_contents($f->getPathname(), false, null, 0, 2000);
        // The empty "silence is golden" files many plugins create are harmless.
        if ($f->getFilename() === 'index.php' && trim(preg_replace('~<\?php|\?>|//[^\n]*|/\*.*?\*/~s', '', $code)) === '') continue;
        $add($f->getPathname(), 'upload', 'A program file in the pictures folder, where there should be none');
    }
    $patterns = array(
        '/\b(eval|assert)\s*\(\s*(base64_decode|gzinflate|gzuncompress|str_rot13)\s*\(/i' => 'Hidden code that runs itself',
        '/\b(eval|assert|system|shell_exec|passthru|popen)\s*\(\s*(stripslashes\s*\(\s*)?\$_(GET|POST|REQUEST|COOKIE)\b/i' => 'Lets a stranger run commands on the website',
        '/\b(FilesMan|c99shell|r57shell)\b/' => 'Looks like a known hacking tool',
    );
    $self = wp_normalize_path(__FILE__);
    foreach (array(WP_PLUGIN_DIR, get_theme_root(), defined('WPMU_PLUGIN_DIR') ? WPMU_PLUGIN_DIR : '') as $folder) {
        if (!$folder) continue;
        foreach (royalman_care_files($folder) as $f) {
            if ($count > 40000) break;
            $count++;
            if (!royalman_care_is_php($f->getFilename()) || $f->getSize() > 1000000 || wp_normalize_path($f->getPathname()) === $self) continue;
            $code = (string) @file_get_contents($f->getPathname());
            foreach ($patterns as $re => $why) {
                if (preg_match($re, $code)) { $add($f->getPathname(), 'suspicious', $why); break; }
            }
        }
    }
    update_option('royalman_care_scan', array('at' => gmdate('c'), 'files' => $count, 'coreChecked' => $sums !== null, 'found' => array_values($found)), false);
}

// Only a file the last scan listed, with one of these types, can be touched.
function royalman_care_finding($path, $types) {
    $scan = get_option('royalman_care_scan');
    if (empty($scan['found'])) return false;
    foreach ($scan['found'] as $f) if ($f['path'] === $path && in_array($f['type'], $types, true)) return true;
    return false;
}

function royalman_care_forget($path) {
    $scan = get_option('royalman_care_scan');
    if (empty($scan['found'])) return;
    $scan['found'] = array_values(array_filter($scan['found'], function ($f) use ($path) { return $f['path'] !== $path; }));
    update_option('royalman_care_scan', $scan, false);
}

function royalman_care_vault() {
    $dir = WP_CONTENT_DIR . '/royalman-quarantine';
    if (!is_dir($dir) && !wp_mkdir_p($dir)) return null;
    if (!is_file($dir . '/.htaccess')) @file_put_contents($dir . '/.htaccess', "Require all denied\nDeny from all\n");
    if (!is_file($dir . '/index.php')) @file_put_contents($dir . '/index.php', "<?php\n// Silence is golden.\n");
    return $dir;
}

// Keeps a copy of a file under a random name that the web server will not run.
function royalman_care_keep($path) {
    $dir = royalman_care_vault();
    if (!$dir) return null;
    $id = strtolower(wp_generate_password(24, false));
    if (!@copy(ABSPATH . $path, "$dir/$id.quarantined")) return null;
    $q = get_option('royalman_care_quarantine', array());
    $q[$id] = array('path' => $path, 'at' => gmdate('c'));
    update_option('royalman_care_quarantine', $q, false);
    return $id;
}

function royalman_care_quarantine($path) {
    // 'suspicious' files in plugins and themes are not moved: the website may need them, so a person must look.
    if (!royalman_care_finding($path, array('upload', 'extra'))) return 'That file is not one the last check marked as safe to move.';
    if (!is_file(ABSPATH . $path)) { royalman_care_forget($path); return 'The file is already gone.'; }
    if (!royalman_care_keep($path)) return 'Could not make a safe copy, so nothing was changed.';
    if (!@unlink(ABSPATH . $path)) return 'The website would not let the plugin move the file.';
    royalman_care_forget($path);
    return true;
}

function royalman_care_restore($id) {
    $q = get_option('royalman_care_quarantine', array());
    $dir = royalman_care_vault();
    if (!isset($q[$id]) || !$dir || !is_file("$dir/$id.quarantined")) return 'That file is not in quarantine.';
    if (!@copy("$dir/$id.quarantined", ABSPATH . $q[$id]['path'])) return 'Could not put the file back.';
    @unlink("$dir/$id.quarantined");
    unset($q[$id]);
    update_option('royalman_care_quarantine', $q, false);
    return true;
}

// Puts back the original of a changed WordPress file, downloaded from wordpress.org and checked against its fingerprint.
function royalman_care_repair($path) {
    if (!royalman_care_finding($path, array('changed'))) return 'That file is not a changed WordPress file.';
    $sums = royalman_care_checksums();
    if (!$sums || !isset($sums[$path])) return 'Could not get the list of original files from wordpress.org.';
    $r = wp_remote_get('https://core.svn.wordpress.org/tags/' . rawurlencode(get_bloginfo('version')) . '/' . $path, array('timeout' => 30));
    if (is_wp_error($r) || wp_remote_retrieve_response_code($r) !== 200) return 'Could not download the original file.';
    $original = wp_remote_retrieve_body($r);
    if (md5($original) !== $sums[$path]) return 'The downloaded file did not match, so nothing was changed.';
    if (!royalman_care_keep($path)) return 'Could not make a safe copy, so nothing was changed.';
    if (@file_put_contents(ABSPATH . $path, $original) === false) return 'The website would not let the plugin write the file.';
    royalman_care_forget($path);
    return true;
}

/* ---------- off-site backups ---------- */

// A copy of the website (database + files, but not wp-config.php with its passwords) is made here, kept in a folder
// the web server won't serve, and fetched by Royalman Cloud with the connection code. Only the newest copy is kept,
// and it is deleted once Royalman Cloud has it.
function royalman_care_backup_dir() {
    $dir = WP_CONTENT_DIR . '/royalman-backups';
    if (!is_dir($dir) && !wp_mkdir_p($dir)) return null;
    if (!is_file($dir . '/.htaccess')) @file_put_contents($dir . '/.htaccess', "Require all denied\nDeny from all\n");
    if (!is_file($dir . '/index.php')) @file_put_contents($dir . '/index.php', "<?php\n// Silence is golden.\n");
    return $dir;
}

// Deletes the copy with this id ('' = every copy).
function royalman_care_backup_forget($id) {
    $dir = royalman_care_backup_dir();
    if (!$dir) return true;
    foreach ((array) glob($dir . '/*') as $f) {
        if (!preg_match('/\.(zip|sql)$/', $f)) continue;
        if ($id === '' || strpos(basename($f), $id . '.') === 0) @unlink($f);
    }
    $b = get_option('royalman_care_backup');
    if ($id === '' || (!empty($b['id']) && $b['id'] === $id)) delete_option('royalman_care_backup');
    return true;
}

function royalman_care_dump($path) {
    global $wpdb;
    $h = @fopen($path, 'w');
    if (!$h) return 'Could not write the database copy.';
    fwrite($h, "-- Royalman Care copy of " . home_url() . " made " . gmdate('c') . "\n-- Table prefix: " . $wpdb->prefix . "\nSET NAMES utf8mb4;\nSET foreign_key_checks = 0;\n\n");
    $tables = $wpdb->get_col($wpdb->prepare('SHOW TABLES LIKE %s', $wpdb->esc_like($wpdb->prefix) . '%'));
    foreach ((array) $tables as $t) {
        $t = str_replace('`', '', $t);
        $create = $wpdb->get_row("SHOW CREATE TABLE `$t`", ARRAY_N);
        if (!$create) continue;
        fwrite($h, "DROP TABLE IF EXISTS `$t`;\n" . $create[1] . ";\n\n");
        $offset = 0;
        do {
            $rows = $wpdb->get_results("SELECT * FROM `$t` LIMIT $offset, 500", ARRAY_A);
            foreach ((array) $rows as $row) {
                $vals = array();
                foreach ($row as $v) $vals[] = $v === null ? 'NULL' : "'" . $wpdb->remove_placeholder_escape($wpdb->_real_escape($v)) . "'";
                fwrite($h, "INSERT INTO `$t` VALUES (" . implode(',', $vals) . ");\n");
            }
            $offset += 500;
        } while (is_array($rows) && count($rows) === 500);
        fwrite($h, "\n");
    }
    fclose($h);
    return true;
}

function royalman_care_backup() {
    if (!class_exists('ZipArchive')) return 'This server has no PHP zip, so a copy cannot be made. Ask your host to switch on the PHP zip extension.';
    if (function_exists('set_time_limit')) @set_time_limit(0);
    @ignore_user_abort(true);
    $dir = royalman_care_backup_dir();
    if (!$dir) return 'Could not create the backup folder.';
    royalman_care_backup_forget('');
    $id = strtolower(wp_generate_password(24, false));
    $sql = "$dir/$id.sql";
    $file = "$dir/$id.zip";
    $r = royalman_care_dump($sql);
    if ($r !== true) { @unlink($sql); return $r; }
    $zip = new ZipArchive();
    if ($zip->open($file, ZipArchive::CREATE) !== true) { @unlink($sql); return 'Could not create the backup file.'; }
    $zip->addFile($sql, 'database.sql');
    $zip->addFromString('READ-ME.txt', "Copy of " . home_url() . " made by Royalman Care on " . gmdate('c') . ".\n\nfiles/ holds the website's files; database.sql holds the database.\nwp-config.php is left out because it holds passwords: keep your own copy, or make a new one with the same table prefix (written at the top of database.sql).\nRoyalman Cloud restores this copy for you on request.\n");
    $root = wp_normalize_path(ABSPATH);
    $skip = array(wp_normalize_path($dir), wp_normalize_path(WP_CONTENT_DIR . '/royalman-quarantine'), wp_normalize_path(WP_CONTENT_DIR . '/cache'),
        wp_normalize_path(WP_CONTENT_DIR . '/upgrade'), wp_normalize_path(WP_CONTENT_DIR . '/updraft'), wp_normalize_path(WP_CONTENT_DIR . '/ai1wm-backups'), wp_normalize_path(WP_CONTENT_DIR . '/backups-dup-lite'));
    $total = filesize($sql);
    $limit = 3 * 1024 * 1024 * 1024;
    foreach (royalman_care_files(ABSPATH) as $f) {
        $p = wp_normalize_path($f->getPathname());
        $rel = substr($p, strlen($root));
        if ($rel === 'wp-config.php' || strpos($rel, '.git/') !== false || strpos($rel, 'node_modules/') !== false || preg_match('/\.(wpress|log)$/i', $rel)) continue;
        $skipped = false;
        foreach ($skip as $s) if (strpos($p, $s . '/') === 0) { $skipped = true; break; }
        if ($skipped || !$f->isReadable()) continue;
        $total += $f->getSize();
        if ($total > $limit) { $zip->close(); @unlink($file); @unlink($sql); return 'The website is bigger than 3 GB, too big for automatic copies. Royalman Cloud will set up the backup by hand.'; }
        $zip->addFile($p, 'files/' . $rel);
    }
    if (!$zip->close()) { @unlink($file); @unlink($sql); return 'Could not finish the backup file (the disk may be full).'; }
    @unlink($sql);
    update_option('royalman_care_backup', array('id' => $id, 'size' => filesize($file), 'sha256' => hash_file('sha256', $file), 'at' => gmdate('c')), false);
    return true;
}

// Royalman Cloud fetches the copy here, with the connection code.
add_action('rest_api_init', function () {
    register_rest_route('royalman-care/v1', '/backup', array('methods' => 'GET', 'permission_callback' => '__return_true', 'callback' => 'royalman_care_backup_send'));
});

function royalman_care_backup_send($req) {
    $key = (string) get_option('royalman_care_key');
    $given = (string) $req->get_header('x_royalman_key');
    $b = get_option('royalman_care_backup');
    $id = (string) $req->get_param('id');
    if ($key === '' || !hash_equals($key, $given) || empty($b['id']) || !preg_match('/^[a-z0-9]{24}$/', $id) || !hash_equals($b['id'], $id)) return new WP_Error('royalman_care', 'Not allowed', array('status' => 403));
    $file = royalman_care_backup_dir() . '/' . $b['id'] . '.zip';
    if (!is_file($file)) return new WP_Error('royalman_care', 'Not found', array('status' => 404));
    if (function_exists('set_time_limit')) @set_time_limit(0);
    while (ob_get_level()) ob_end_clean();
    header('Content-Type: application/zip');
    header('Content-Length: ' . filesize($file));
    header('Cache-Control: no-store');
    readfile($file);
    exit;
}

/* ---------- every five minutes ---------- */

add_filter('cron_schedules', function ($s) {
    $s['royalman_five'] = array('interval' => 300, 'display' => 'Every five minutes');
    return $s;
});
add_action('royalman_care_cron', 'royalman_care_sync');
add_action('init', function () {
    if (!wp_next_scheduled('royalman_care_cron')) wp_schedule_event(time() + 60, 'royalman_five', 'royalman_care_cron');
});
register_deactivation_hook(__FILE__, function () { wp_clear_scheduled_hook('royalman_care_cron'); });

/* ---------- Settings → Royalman Care ---------- */

add_action('admin_menu', function () {
    add_options_page('Royalman Care', 'Royalman Care', 'manage_options', 'royalman-care', 'royalman_care_page');
});

function royalman_care_page() {
    if (!current_user_can('manage_options')) return;
    $message = '';
    if (isset($_POST['royalman_care_save']) && check_admin_referer('royalman_care')) {
        $key = sanitize_text_field(wp_unslash(isset($_POST['royalman_care_key']) ? $_POST['royalman_care_key'] : ''));
        if ($key !== '') update_option('royalman_care_key', $key, false);
        $r = royalman_care_sync();
        $message = $r === true ? 'Connected to Royalman Cloud.' : $r;
    }
    $last = get_option('royalman_care_last');
    echo '<div class="wrap"><h1>Royalman Care</h1>';
    if ($message) echo '<div class="notice notice-info"><p>' . esc_html($message) . '</p></div>';
    echo '<p>Paste the connection code Royalman Cloud gave you, then press the button.</p><form method="post">';
    wp_nonce_field('royalman_care');
    echo '<input type="password" name="royalman_care_key" class="regular-text" autocomplete="off" placeholder="' . (get_option('royalman_care_key') ? 'Code saved' : 'Connection code') . '"> ';
    echo '<button class="button button-primary" name="royalman_care_save" value="1">Connect / check now</button></form>';
    if ($last) echo '<p>Last contact: ' . esc_html(human_time_diff($last)) . ' ago.</p>';
    echo '</div>';
}
