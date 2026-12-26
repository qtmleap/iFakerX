require 'minitest/autorun'
require 'json'
require 'openssl'
require 'spaceship'
require File.expand_path('../fastlane/provisioning_spaceship.rb', __dir__)

class ProvisioningSpaceshipAdapterTest < Minitest::Test
  T = IfakerxProvisioning
  BUNDLE_BODY = { data: { type: 'bundleIds', id: 'B1', attributes: { identifier: 'jp.qleap.ifakerx', name: 'iFakerX', platform: 'IOS' } } }.to_json
  JSON_HEADERS = { 'Content-Type' => 'application/json' }.freeze

  def setup
    key = OpenSSL::PKey::EC.generate('prime256v1')
    @token = Spaceship::ConnectAPI::Token.new(key_id: 'ABCDE12345', issuer_id: '00000000-0000-0000-0000-000000000000', key: key)
    @client = T::SpaceshipClient.new(@token)
    @calls = []
  end

  def stub_transport(client, method, path, &responder)
    calls = @calls
    stubs = Faraday::Adapter::Test::Stubs.new
    stubs.public_send(method, path) do |env|
      calls << [env.method, env.request_headers['Authorization']]
      responder.call(calls.length)
    end
    client.instance_variable_get(:@client).builder.adapter(:test, stubs)
  end

  def create_bundle
    @client.create_bundle_id(name: 'iFakerX', identifier: 'jp.qleap.ifakerx')
  end

  %w[SPACESHIP_DEBUG SPACESHIP_PROXY SPACESHIP_PROXY_SSL_VERIFY_NONE].each do |name|
    define_method("test_authentication_rejects_#{name.downcase}_before_loading_credentials") do
      ['1', 'false', 'https://127.0.0.1:8888', ''].each do |value|
        error = assert_raises(T::Failure) { T::SpaceshipClient.authenticate!({ name => value }) }
        assert_equal 'Custom Spaceship transport settings are not permitted', error.message
      end
    end
  end

  def test_authentication_checks_process_transport_settings_even_with_an_explicit_environment
    name = 'SPACESHIP_DEBUG'
    previous = ENV[name]
    ENV[name] = '1'
    error = assert_raises(T::Failure) { T::SpaceshipClient.authenticate!({}) }
    assert_equal 'Custom Spaceship transport settings are not permitted', error.message
  ensure
    previous.nil? ? ENV.delete(name) : ENV[name] = previous
  end

  def test_create_uses_isolated_writer_and_leaves_native_clients_untouched
    assert_instance_of T::SingleShotProvisioningClient, @client.writer
    assert_equal Spaceship::ConnectAPI::Provisioning::Client, Spaceship::ConnectAPI::Provisioning::Client.instance_method(:post).owner
  end

  def test_successful_create_is_one_authenticated_transport_call
    stub_transport(@client.writer, :post, '/v1/bundleIds') { |_n| [201, JSON_HEADERS, BUNDLE_BODY] }
    assert_equal 'B1', create_bundle.id
    assert_equal 1, @calls.length
    assert_match(/\ABearer .+\./, @calls.first.last)
  end

  [401, 403, 429, 500, 502, 503, 504].each do |status|
    define_method("test_create_status_#{status}_makes_exactly_one_transport_call") do
      stub_transport(@client.writer, :post, '/v1/bundleIds') { |_n| [status, {}, ''] }
      assert_raises(StandardError) { create_bundle }
      assert_equal 1, @calls.length
    end
  end

  def test_create_html_gateway_bodies_make_exactly_one_transport_call
    ['<h3>Bad Gateway</h3>', '<title>302 Found</title>', '<title>503 Service Temporarily Unavailable</title>'].each do |body|
      @calls.clear
      # A request locks the client's Faraday builder, so each body needs a client that can still be stubbed.
      @client = T::SpaceshipClient.new(@token)
      stub_transport(@client.writer, :post, '/v1/bundleIds') { |_n| [200, { 'Content-Type' => 'text/html' }, body] }
      assert_raises(StandardError) { create_bundle }
      assert_equal 1, @calls.length, body
    end
  end

  def test_create_could_not_process_502_makes_exactly_one_transport_call
    stub_transport(@client.writer, :post, '/v1/bundleIds') { |_n| [502, {}, 'Could not process this request'] }
    assert_raises(Spaceship::BadGatewayError) { create_bundle }
    assert_equal 1, @calls.length
  end

  [Faraday::TimeoutError, Faraday::ConnectionFailed, Faraday::SSLError].each do |error|
    define_method("test_create_#{error.name.split('::').last}_makes_exactly_one_transport_call") do
      stub_transport(@client.writer, :post, '/v1/bundleIds') { |_n| raise error, 'boom' }
      assert_raises(error) { create_bundle }
      assert_equal 1, @calls.length
    end
  end

  def test_profile_create_makes_exactly_one_transport_call_on_failure
    stub_transport(@client.writer, :post, '/v1/profiles') { |_n| [500, {}, ''] }
    assert_raises(StandardError) { @client.create_profile(name: 'iFakerX App Store', bundle_id_id: 'B1', certificate_id: T::CERTIFICATE_ID) }
    assert_equal 1, @calls.length
  end

  def test_create_failure_is_reported_as_uncertain_by_the_orchestrator
    stub_transport(@client.writer, :post, '/v1/bundleIds') { |_n| [503, {}, ''] }
    journal = Struct.new(:events) { def record(event); events << event; end }.new([])
    assert_raises(T::UncertainOutcome) { T.write_once(journal, 'create_bundle_id', T::TARGETS[0]) { create_bundle } }
    assert_equal %w[intent unknown], journal.events.map { |event| event[:event] }
    assert_equal 1, @calls.length
  end

  def test_read_only_requests_keep_native_retry_behavior
    reader = Spaceship::ConnectAPI::Provisioning::Client.new(token: @token)
    stub_transport(reader, :get, '/v1/bundleIds') { |n| n == 1 ? [500, {}, ''] : [200, JSON_HEADERS, { data: [] }.to_json] }
    reader.get('v1/bundleIds')
    assert_equal 2, @calls.length
    assert_equal 'Bearer', @calls.last.last.split.first
  end
end
