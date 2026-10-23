require 'json'

module IfakerxRelease
  ROOT = File.expand_path('..', __dir__).freeze
  CONFIG_PATH = File.join(ROOT, 'release/config.json').freeze
  COMMAND_OPTIONS = {
    'preflight' => [],
    'prepare' => [:output],
    'archive' => [:prepared, :output],
    'export' => [:archive, :output]
  }.freeze
  OPTIONAL_OPTIONS = { 'prepare' => [:flavor], 'archive' => [:signing, :flavor], 'export' => [:signing, :flavor] }.freeze

  def self.config
    configuration = JSON.parse(File.read(CONFIG_PATH))
    { 'FASTLANE_TEAM_ID' => 'teamId', 'FASTLANE_APP_IDENTIFIER' => 'bundleId' }.each do |variable, field|
      value = ENV[variable]
      raise ArgumentError, "#{variable} conflicts with release/config.json" if value && !value.empty? && value != configuration.fetch(field)
    end
    configuration
  end

  def self.command(phase, options = {})
    required = COMMAND_OPTIONS.fetch(phase) { raise ArgumentError, 'Unsupported local release phase' }
    normalized = options.transform_keys(&:to_sym)
    optional = OPTIONAL_OPTIONS.fetch(phase, [])
    raise ArgumentError, 'Unknown release option' unless (normalized.keys - required - optional).empty?
    if normalized.key?(:flavor) && !%w[standard public-hme].include?(normalized[:flavor])
      raise ArgumentError, 'Invalid release flavor'
    end
    if phase == 'archive' && normalized.key?(:signing) && normalized[:flavor] != 'public-hme'
      raise ArgumentError, 'Unknown release option'
    end
    arguments = ['node', File.join(ROOT, 'scripts/release/release.mjs'), phase]
    arguments.concat(['--root', ROOT, '--config', CONFIG_PATH]) if ['preflight', 'prepare'].include?(phase)
    arguments.concat(['--root', ROOT]) if ['archive', 'export'].include?(phase) && normalized[:flavor] == 'public-hme'
    required.each do |name|
      value = normalized[name]
      unless value.is_a?(String) && !value.strip.empty? && !value.include?("\0")
        raise ArgumentError, "Explicit #{name} path is required"
      end
      arguments.concat(["--#{name}", File.expand_path(value, ROOT)])
    end
    optional.each do |name|
      next unless normalized.key?(name)
      value = normalized[name]
      if name == :flavor
        arguments.concat(['--flavor', value])
        next
      end
      unless value.is_a?(String) && !value.strip.empty? && !value.include?("\0")
        raise ArgumentError, "Explicit #{name} path is required"
      end
      arguments.concat(["--#{name}", File.expand_path(value, ROOT)])
    end
    arguments
  end

  def self.without_credentials
    private_values = ENV.select { |name, _value| /\A(?:ASC_|MATCH_)/.match?(name) }
    private_values.each_key { |name| ENV.delete(name) }
    yield
  ensure
    private_values&.each { |name, value| ENV[name] = value }
  end

  def self.validate_credentials!(environment = ENV)
    unless /\A[A-Z0-9]{10}\z/.match?(environment.fetch('ASC_KEY_ID', ''))
      raise ArgumentError, 'ASC_KEY_ID must contain 10 uppercase letters or digits'
    end
    unless /\A[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}\z/.match?(environment.fetch('ASC_ISSUER_ID', ''))
      raise ArgumentError, 'ASC_ISSUER_ID must be a Team API key issuer UUID'
    end
    value = environment.fetch('ASC_FILE_PATH', '')
    unless value.is_a?(String) && !value.strip.empty? && !value.include?("\0")
      raise ArgumentError, 'ASC_FILE_PATH must reference a local private key'
    end
    filename = File.expand_path(value, ROOT)
    unless File.file?(filename) && !File.symlink?(filename) && File.realpath(filename).start_with?(File.realpath(ROOT) + File::SEPARATOR)
      raise ArgumentError, 'ASC_FILE_PATH must reference a regular private key inside this workspace'
    end
    unless File.stat(filename).mode & 0o777 == 0o600
      raise ArgumentError, 'ASC_FILE_PATH must have permissions 0600'
    end
    true
  rescue Errno::ENOENT, Errno::EACCES, Errno::ENOTDIR
    raise ArgumentError, 'ASC_FILE_PATH cannot be accessed'
  end
end
