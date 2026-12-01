<?php
// Copy this file to adarsha-config.php in the directory ABOVE public_html (outside the web root on Hostinger),
// or keep as public_html/api/config.php (which is protected from public download by .htaccess).
return [
    'db_host'    => 'localhost',
    'db_name'    => 'your_db_name',
    'db_user'    => 'your_db_user',
    'db_pass'    => 'your_db_password',
    'jwt_secret' => 'your_jwt_secret_at_least_32_chars',
    // Hostinger Domain SMTP (smtp.hostinger.com:465 SMTPS, or 587 STARTTLS) or Gmail App Password.
    // Also configurable in Admin → Restaurant Settings → SMTP Mail Notifications.
    'smtp_host'       => 'smtp.hostinger.com',
    'smtp_port'       => 465,
    'smtp_encryption' => 'smtps',
    'smtp_user'       => 'info@adarsha.jp',
    'smtp_pass'       => '',
    'smtp_from'       => 'info@adarsha.jp',
    'smtp_from_name'  => 'アダルサ (Adarsha)',
    'smtp_reply_to'   => 'info@adarsha.jp',
    'mail_notify_to'  => 'info@adarsha.jp',
    // Used only when SMTP is not configured. Must be a mailbox on this Hostinger domain.
    'mail_from'       => 'info@adarsha.jp',
];
